package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"tailscale.com/tstest/integration"
	"tailscale.com/tstest/integration/testcontrol"
)

func startTestControl(t *testing.T) string {
	t.Helper()
	derpMap := integration.RunDERPAndSTUN(t, t.Logf, "127.0.0.1")

	ctrl := &testcontrol.Server{
		DERPMap:          derpMap,
		MagicDNSDomain:   "tail-test.ts.net",
		AllNodesSameUser: true,
	}
	ctrl.HTTPTestServer = httptest.NewUnstartedServer(ctrl)
	ctrl.HTTPTestServer.Start()
	t.Cleanup(ctrl.HTTPTestServer.Close)
	return ctrl.HTTPTestServer.URL
}

func waitForRunning(t *testing.T, ch <-chan StatusEvent) StatusEvent {
	t.Helper()
	deadline := time.After(30 * time.Second)
	for {
		select {
		case ev := <-ch:
			if ev.BackendState == "Running" && len(ev.TailscaleIPs) > 0 {
				return ev
			}
		case <-deadline:
			t.Fatal("timed out waiting for bridge to reach Running with TailscaleIP")
		}
	}
}

func TestBridgeForwardingDialAndTokenAuth(t *testing.T) {
	controlURL := startTestControl(t)

	// Private local channel on the home side that receives forwarded Tailscale streams.
	forwardLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen forward channel: %v", err)
	}
	t.Cleanup(func() { _ = forwardLn.Close() })

	const homeToken = "home-secret-token-256-bit"
	const peerToken = "peer-secret-token-256-bit"

	receivedCaller := make(chan forwardHeader, 1)
	var acceptWG sync.WaitGroup
	acceptWG.Add(1)
	go func() {
		defer acceptWG.Done()
		conn, err := forwardLn.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		reader := bufio.NewReader(conn)
		line, err := reader.ReadBytes('\n')
		if err != nil {
			return
		}
		var hdr forwardHeader
		if err := json.Unmarshal(line, &hdr); err != nil {
			return
		}
		receivedCaller <- hdr
		// Echo raw bytes back to verify transparent bidirectional streaming.
		buf := make([]byte, 32)
		n, err := reader.Read(buf)
		if err != nil && err != io.EOF {
			return
		}
		_, _ = conn.Write([]byte("echo:" + string(buf[:n])))
	}()

	homeEvents := make(chan StatusEvent, 32)
	homeBridge, err := StartBridge(StartConfig{
		StateDir:    filepath.Join(t.TempDir(), "home"),
		Hostname:    "infinitary-home",
		ListenPort:  47623,
		ForwardAddr: forwardLn.Addr().String(),
		Token:       homeToken,
		ControlURL:  controlURL,
	}, func(v any) {
		if ev, ok := v.(StatusEvent); ok {
			select {
			case homeEvents <- ev:
			default:
			}
		}
	})
	if err != nil {
		t.Fatalf("start home bridge: %v", err)
	}
	t.Cleanup(func() { _ = homeBridge.Close() })

	peerEvents := make(chan StatusEvent, 32)
	peerBridge, err := StartBridge(StartConfig{
		StateDir:   filepath.Join(t.TempDir(), "peer"),
		Hostname:   "infinitary-work",
		Token:      peerToken,
		ControlURL: controlURL,
	}, func(v any) {
		if ev, ok := v.(StatusEvent); ok {
			select {
			case peerEvents <- ev:
			default:
			}
		}
	})
	if err != nil {
		t.Fatalf("start peer bridge: %v", err)
	}
	t.Cleanup(func() { _ = peerBridge.Close() })

	homeStatus := waitForRunning(t, homeEvents)
	_ = waitForRunning(t, peerEvents)

	if homeStatus.SelfName != "infinitary-home" {
		t.Fatalf("expected SelfName infinitary-home, got %q", homeStatus.SelfName)
	}

	// 1. Wrong token on local dial proxy must be rejected immediately.
	badConn, err := net.DialTimeout("tcp", peerBridge.DialAddr(), 3*time.Second)
	if err != nil {
		t.Fatalf("dial proxy bad token: %v", err)
	}
	_, _ = badConn.Write([]byte(`{"token":"wrong-token","target":"` + homeStatus.TailscaleIPs[0] + `:47623"}` + "\n"))
	_ = badConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	one := make([]byte, 1)
	if _, err := badConn.Read(one); err == nil {
		t.Fatal("expected dial proxy to close connection on invalid token")
	}
	_ = badConn.Close()

	// 2. Valid token dials home over Tailscale, forwards raw bytes, and delivers caller facts.
	conn, err := net.DialTimeout("tcp", peerBridge.DialAddr(), 5*time.Second)
	if err != nil {
		t.Fatalf("dial proxy: %v", err)
	}
	defer conn.Close()

	reqLine, _ := json.Marshal(dialRequest{
		Token:  peerToken,
		Target: net.JoinHostPort(homeStatus.TailscaleIPs[0], "47623"),
	})
	if _, err := conn.Write(append(reqLine, '\n')); err != nil {
		t.Fatalf("write dial request: %v", err)
	}
	reader := bufio.NewReader(conn)
	respLine, err := reader.ReadBytes('\n')
	if err != nil {
		t.Fatalf("read dial response: %v", err)
	}
	var resp dialResponse
	if err := json.Unmarshal(respLine, &resp); err != nil {
		t.Fatalf("parse dial response: %v", err)
	}
	if !resp.OK {
		t.Fatalf("dial proxy failed: %s", resp.Error)
	}

	if _, err := conn.Write([]byte("hello-tls-bytes")); err != nil {
		t.Fatalf("write payload: %v", err)
	}
	reply := make([]byte, 64)
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	n, err := reader.Read(reply)
	if err != nil && err != io.EOF {
		t.Fatalf("read echo: %v", err)
	}
	if got := string(reply[:n]); got != "echo:hello-tls-bytes" {
		t.Fatalf("unexpected echo payload: %q", got)
	}

	select {
	case hdr := <-receivedCaller:
		if hdr.Token != homeToken {
			t.Fatalf("expected home token %q, got %q", homeToken, hdr.Token)
		}
		if hdr.Caller.TailscaleIP == "" {
			t.Fatal("expected non-empty caller TailscaleIP")
		}
		if !strings.Contains(hdr.Caller.NodeName, "infinitary-work") && !strings.Contains(hdr.Caller.DNSName, "infinitary-work") {
			t.Fatalf("expected caller identity for infinitary-work, got %+v", hdr.Caller)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for forwarded caller header")
	}

	// 3. CertPair reports HTTPS disabled cleanly when the testcontrol tailnet has no CertDomains.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, _, _, err := homeBridge.CertPair(ctx, ""); err == nil {
		t.Fatal("expected CertPair to fail when HTTPS certificates are not enabled")
	} else if !strings.Contains(err.Error(), "HTTPS certificates are not enabled") {
		t.Fatalf("unexpected CertPair error: %v", err)
	}

	// 4. Logout signs out and restarts interactive login so a fresh sign-in state is emitted.
	logoutCtx, logoutCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer logoutCancel()
	if err := homeBridge.Logout(logoutCtx); err != nil {
		t.Fatalf("Logout failed: %v", err)
	}
	deadline := time.Now().Add(10 * time.Second)
	gotNeedsLogin := false
	for time.Now().Before(deadline) {
		select {
		case ev := <-homeEvents:
			if ev.BackendState == "NeedsLogin" && ev.AuthURL != "" {
				gotNeedsLogin = true
			}
		case <-time.After(100 * time.Millisecond):
		}
		if gotNeedsLogin {
			break
		}
	}
	if !gotNeedsLogin {
		t.Fatal("expected NeedsLogin status after Logout")
	}
	acceptWG.Wait()
}

// proxyRequest writes one request line on a bridge's local dial proxy and reads its answer.
func proxyRequest(t *testing.T, b *Bridge, req dialRequest) (net.Conn, *bufio.Reader, dialResponse) {
	t.Helper()
	conn, err := net.DialTimeout("tcp", b.DialAddr(), 5*time.Second)
	if err != nil {
		t.Fatalf("dial proxy: %v", err)
	}
	line, _ := json.Marshal(req)
	if _, err := conn.Write(append(line, '\n')); err != nil {
		t.Fatalf("write proxy request: %v", err)
	}
	reader := bufio.NewReader(conn)
	_ = conn.SetReadDeadline(time.Now().Add(20 * time.Second))
	respLine, err := reader.ReadBytes('\n')
	if err != nil {
		t.Fatalf("read proxy response: %v", err)
	}
	_ = conn.SetReadDeadline(time.Time{})
	var resp dialResponse
	if err := json.Unmarshal(respLine, &resp); err != nil {
		t.Fatalf("parse proxy response: %v", err)
	}
	return conn, reader, resp
}

// A dial-only device listens on its tailnet while the proxy connection that
// asked stays open (a move's reach check, docs/devices.md "The Ready list"):
// a peer's dial reaches the asker's loopback channel under the token, the
// answer names this device's addresses, and closing the ask stops the listen.
func TestBridgeListenThroughDialProxy(t *testing.T) {
	controlURL := startTestControl(t)

	forwardLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen forward channel: %v", err)
	}
	t.Cleanup(func() { _ = forwardLn.Close() })

	const destToken = "dest-secret-token-256-bit"
	const peerToken = "peer-secret-token-256-bit"
	start := func(name, token string) (*Bridge, StatusEvent) {
		events := make(chan StatusEvent, 32)
		b, err := StartBridge(StartConfig{
			StateDir:   filepath.Join(t.TempDir(), name),
			Hostname:   name,
			Token:      token,
			ControlURL: controlURL,
		}, func(v any) {
			if ev, ok := v.(StatusEvent); ok {
				select {
				case events <- ev:
				default:
				}
			}
		})
		if err != nil {
			t.Fatalf("start %s bridge: %v", name, err)
		}
		t.Cleanup(func() { _ = b.Close() })
		return b, waitForRunning(t, events)
	}
	dest, destStatus := start("infinitary-dest", destToken)
	peer, _ := start("infinitary-old-home", peerToken)
	target := net.JoinHostPort(destStatus.TailscaleIPs[0], "47623")

	// A forward address off loopback listens nowhere.
	offLoopback, _, refused := proxyRequest(t, dest, dialRequest{Token: destToken, Listen: 47623, ForwardAddr: "10.0.0.5:9"})
	_ = offLoopback.Close()
	if refused.OK {
		t.Fatal("expected a listen forwarding off loopback to be refused")
	}

	control, _, listening := proxyRequest(t, dest, dialRequest{Token: destToken, Listen: 47623, ForwardAddr: forwardLn.Addr().String()})
	if !listening.OK {
		t.Fatalf("listen failed: %s", listening.Error)
	}
	if len(listening.TailscaleIPs) == 0 || listening.TailscaleIPs[0] != destStatus.TailscaleIPs[0] || listening.DNSName != destStatus.DNSName {
		t.Fatalf("listen answered %+v, want the device's own %v and %q", listening, destStatus.TailscaleIPs, destStatus.DNSName)
	}

	// The first connection forwarded answers through the asker's channel; any later one is closed at once.
	heard := make(chan forwardHeader, 1)
	go func() {
		for first := true; ; first = false {
			conn, err := forwardLn.Accept()
			if err != nil {
				return
			}
			if !first {
				_ = conn.Close()
				continue
			}
			go func(conn net.Conn) {
				defer conn.Close()
				reader := bufio.NewReader(conn)
				line, err := reader.ReadBytes('\n')
				if err != nil {
					return
				}
				var hdr forwardHeader
				if json.Unmarshal(line, &hdr) == nil {
					heard <- hdr
				}
				buf := make([]byte, 32)
				n, _ := reader.Read(buf)
				_, _ = conn.Write([]byte("dest:" + string(buf[:n])))
			}(conn)
		}
	}()

	dialed, reader, resp := proxyRequest(t, peer, dialRequest{Token: peerToken, Target: target})
	if !resp.OK {
		t.Fatalf("peer could not dial the listen: %s", resp.Error)
	}
	if _, err := dialed.Write([]byte("hello")); err != nil {
		t.Fatalf("write through listen: %v", err)
	}
	reply := make([]byte, 32)
	_ = dialed.SetReadDeadline(time.Now().Add(10 * time.Second))
	n, err := reader.Read(reply)
	if err != nil && err != io.EOF {
		t.Fatalf("read through listen: %v", err)
	}
	if got := string(reply[:n]); got != "dest:hello" {
		t.Fatalf("unexpected reply through listen: %q", got)
	}
	_ = dialed.Close()
	select {
	case hdr := <-heard:
		if hdr.Token != destToken {
			t.Fatalf("expected the asker's token, got %q", hdr.Token)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for the forwarded header")
	}

	// Closing the ask stops the listen: the peer's dials there soon find nothing listening.
	_ = control.Close()
	deadline := time.Now().Add(15 * time.Second)
	for {
		again, _, after := proxyRequest(t, peer, dialRequest{Token: peerToken, Target: target})
		_ = again.Close()
		if !after.OK {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the listen still answered after its ask closed")
		}
		time.Sleep(200 * time.Millisecond)
	}
}
