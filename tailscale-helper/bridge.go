package main

import (
	"bufio"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"os"
	"strings"
	"sync"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/ipn"
	"tailscale.com/tsnet"
)

// StartConfig holds the per-run parameters delivered over stdin by Infinitary.
// Secrets such as Token never travel on the command line.
type StartConfig struct {
	StateDir    string `json:"stateDir"`
	Hostname    string `json:"hostname"`
	ListenPort  int    `json:"listenPort"`
	ForwardAddr string `json:"forwardAddr"`
	Token       string `json:"token"`
	// ControlURL is optional and intended only for tests against testcontrol.
	ControlURL string `json:"controlUrl,omitempty"`
	// AuthKey is optional and intended only for tests; production sign-in uses AuthURL.
	AuthKey string `json:"authKey,omitempty"`
}

// CallerFacts holds Tailscale peer metadata sent ahead of each forwarded byte stream.
// Infinitary displays this metadata and never uses it to decide admission.
type CallerFacts struct {
	NodeName    string `json:"nodeName,omitempty"`
	DNSName     string `json:"dnsName,omitempty"`
	LoginName   string `json:"loginName,omitempty"`
	DisplayName string `json:"displayName,omitempty"`
	TailscaleIP string `json:"tailscaleIP,omitempty"`
}

// StatusEvent reports the built-in Tailscale device's current state.
type StatusEvent struct {
	Event           string   `json:"event"`
	BackendState    string   `json:"backendState"`
	AuthURL         string   `json:"authUrl,omitempty"`
	Tailnet         string   `json:"tailnet,omitempty"`
	Account         string   `json:"account,omitempty"`
	SelfName        string   `json:"selfName,omitempty"`
	DNSName         string   `json:"dnsName,omitempty"`
	TailscaleIPs    []string `json:"tailscaleIPs,omitempty"`
	KeyExpiry       string   `json:"keyExpiry,omitempty"`
	MagicDNSEnabled bool     `json:"magicDnsEnabled"`
	HTTPSEnabled    bool     `json:"httpsEnabled"`
	CertDomains     []string `json:"certDomains,omitempty"`
}

type forwardHeader struct {
	Token  string      `json:"token"`
	Caller CallerFacts `json:"caller"`
}

// dialRequest is the first line on the local dial proxy: a dial to Target, or,
// with Listen set, a listen on this device's tailnet port Listen held open
// while the proxy connection stays open, each connection forwarded to
// ForwardAddr on loopback under the same token, as incoming streams are.
type dialRequest struct {
	Token       string `json:"token"`
	Target      string `json:"target"`
	Listen      int    `json:"listen,omitempty"`
	ForwardAddr string `json:"forwardAddr,omitempty"`
}

type dialResponse struct {
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
	// A listen's answer: this device's Tailscale addresses and MagicDNS name, where it listens.
	TailscaleIPs []string `json:"tailscaleIPs,omitempty"`
	DNSName      string   `json:"dnsName,omitempty"`
}

// Bridge runs one tsnet.Server, forwarding incoming Tailscale TCP connections
// to Infinitary's private local channel and serving a token-authenticated local
// loopback dial proxy for outgoing Tailscale connections.
type Bridge struct {
	cfg      StartConfig
	emit     func(any)
	srv      *tsnet.Server
	lc       *local.Client
	dialLn   net.Listener
	tsLn     net.Listener
	ctx      context.Context
	cancel   context.CancelFunc
	wg       sync.WaitGroup
	closeMu  sync.Mutex
	closed   bool
	statusMu sync.Mutex
	lastJSON string
	lastAuth string
}

// StartBridge starts tsnet, opens the local dial proxy and optional Tailscale listener,
// and begins watching IPN status updates.
func StartBridge(cfg StartConfig, emit func(any)) (*Bridge, error) {
	if cfg.StateDir == "" {
		return nil, errors.New("stateDir is required")
	}
	if cfg.Hostname == "" {
		return nil, errors.New("hostname is required")
	}
	if cfg.Token == "" {
		return nil, errors.New("token is required")
	}
	if err := os.MkdirAll(cfg.StateDir, 0o700); err != nil {
		return nil, fmt.Errorf("create stateDir: %w", err)
	}
	// Belt-and-suspenders beside the ts_omit_logtail build tag.
	_ = os.Setenv("TS_NO_LOGS_NO_SUPPORT", "true")

	dialLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("listen dial proxy: %w", err)
	}

	srv := &tsnet.Server{
		Dir:        cfg.StateDir,
		Hostname:   cfg.Hostname,
		ControlURL: cfg.ControlURL,
		AuthKey:    cfg.AuthKey,
		Logf:       func(string, ...any) {},
		UserLogf:   func(string, ...any) {},
	}

	if err := srv.Start(); err != nil {
		_ = dialLn.Close()
		return nil, fmt.Errorf("start tsnet: %w", err)
	}
	lc, err := srv.LocalClient()
	if err != nil {
		_ = srv.Close()
		_ = dialLn.Close()
		return nil, fmt.Errorf("tsnet local client: %w", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	b := &Bridge{
		cfg:    cfg,
		emit:   emit,
		srv:    srv,
		lc:     lc,
		dialLn: dialLn,
		ctx:    ctx,
		cancel: cancel,
	}

	if cfg.ListenPort > 0 && cfg.ForwardAddr != "" {
		tsLn, err := srv.Listen("tcp", fmt.Sprintf(":%d", cfg.ListenPort))
		if err != nil {
			cancel()
			_ = srv.Close()
			_ = dialLn.Close()
			return nil, fmt.Errorf("tsnet listen :%d: %w", cfg.ListenPort, err)
		}
		b.tsLn = tsLn
		b.wg.Add(1)
		go b.acceptTailscale()
	}

	b.wg.Add(2)
	go b.acceptDialProxy()
	go b.watchStatus()

	return b, nil
}

// DialAddr returns the local loopback address of the outgoing Tailscale dial proxy.
func (b *Bridge) DialAddr() string {
	return b.dialLn.Addr().String()
}

// CertPair fetches the PEM-encoded TLS certificate and private key for the given
// MagicDNS domain (or this device's first CertDomain when domain is empty).
func (b *Bridge) CertPair(ctx context.Context, domain string) (string, []byte, []byte, error) {
	target := strings.TrimSpace(domain)
	if target == "" {
		st, err := b.lc.StatusWithoutPeers(ctx)
		if err != nil {
			return "", nil, nil, err
		}
		if len(st.CertDomains) == 0 {
			return "", nil, nil, errors.New("HTTPS certificates are not enabled on this Tailscale network")
		}
		target = st.CertDomains[0]
	}
	certPEM, keyPEM, err := b.lc.CertPair(ctx, target)
	if err != nil {
		return target, nil, nil, err
	}
	return target, certPEM, keyPEM, nil
}

// Logout signs this device out of its Tailscale network and immediately starts
// interactive login so a fresh sign-in link is emitted without toggling off/on.
func (b *Bridge) Logout(ctx context.Context) error {
	if err := b.lc.Logout(ctx); err != nil {
		return err
	}
	return b.lc.StartLoginInteractive(ctx)
}

// Close shuts down listeners and the tsnet server cleanly.
func (b *Bridge) Close() error {
	b.closeMu.Lock()
	if b.closed {
		b.closeMu.Unlock()
		return nil
	}
	b.closed = true
	b.closeMu.Unlock()

	b.cancel()
	if b.tsLn != nil {
		_ = b.tsLn.Close()
	}
	_ = b.dialLn.Close()
	err := b.srv.Close()
	b.wg.Wait()
	return err
}

func (b *Bridge) acceptTailscale() {
	defer b.wg.Done()
	for {
		conn, err := b.tsLn.Accept()
		if err != nil {
			if b.ctx.Err() != nil || errors.Is(err, net.ErrClosed) {
				return
			}
			b.emit(map[string]any{"event": "error", "message": fmt.Sprintf("accept tailscale: %v", err)})
			return
		}
		b.wg.Add(1)
		go func(c net.Conn) {
			defer b.wg.Done()
			b.forwardIncoming(c)
		}(conn)
	}
}

func (b *Bridge) forwardIncoming(tsConn net.Conn) {
	b.forwardTo(tsConn, b.cfg.ForwardAddr)
}

func (b *Bridge) forwardTo(tsConn net.Conn, forwardAddr string) {
	defer tsConn.Close()

	caller := b.lookupCaller(tsConn.RemoteAddr())
	dialer := net.Dialer{Timeout: 5 * time.Second}
	localConn, err := dialer.DialContext(b.ctx, "tcp", forwardAddr)
	if err != nil {
		return
	}
	defer localConn.Close()

	hdr, err := json.Marshal(forwardHeader{
		Token:  b.cfg.Token,
		Caller: caller,
	})
	if err != nil {
		return
	}
	hdr = append(hdr, '\n')
	_ = localConn.SetWriteDeadline(time.Now().Add(5 * time.Second))
	if _, err := localConn.Write(hdr); err != nil {
		return
	}
	_ = localConn.SetWriteDeadline(time.Time{})

	pipeBoth(tsConn, localConn)
}

func (b *Bridge) lookupCaller(addr net.Addr) CallerFacts {
	var facts CallerFacts
	if addr == nil {
		return facts
	}
	raw := addr.String()
	if host, _, err := net.SplitHostPort(raw); err == nil {
		facts.TailscaleIP = host
	} else {
		facts.TailscaleIP = raw
	}
	ctx, cancel := context.WithTimeout(b.ctx, 3*time.Second)
	defer cancel()
	who, err := b.lc.WhoIs(ctx, raw)
	if err != nil || who == nil {
		return facts
	}
	if who.Node != nil {
		if who.Node.ComputedName != "" {
			facts.NodeName = who.Node.ComputedName
		} else if who.Node.Hostinfo.Valid() {
			facts.NodeName = who.Node.Hostinfo.Hostname()
		}
		facts.DNSName = strings.TrimSuffix(who.Node.Name, ".")
	}
	if who.UserProfile != nil {
		facts.LoginName = who.UserProfile.LoginName
		facts.DisplayName = who.UserProfile.DisplayName
	}
	return facts
}

func (b *Bridge) acceptDialProxy() {
	defer b.wg.Done()
	for {
		conn, err := b.dialLn.Accept()
		if err != nil {
			if b.ctx.Err() != nil || errors.Is(err, net.ErrClosed) {
				return
			}
			return
		}
		b.wg.Add(1)
		go func(c net.Conn) {
			defer b.wg.Done()
			b.handleDialProxy(c)
		}(conn)
	}
}

func (b *Bridge) handleDialProxy(localConn net.Conn) {
	defer localConn.Close()

	_ = localConn.SetReadDeadline(time.Now().Add(5 * time.Second))
	reader := bufio.NewReader(io.LimitReader(localConn, 4096))
	line, err := reader.ReadBytes('\n')
	if err != nil {
		return
	}
	_ = localConn.SetReadDeadline(time.Time{})

	var req dialRequest
	if err := json.Unmarshal(line, &req); err != nil {
		return
	}
	if subtle.ConstantTimeCompare([]byte(req.Token), []byte(b.cfg.Token)) != 1 {
		return
	}
	if req.Listen > 0 {
		b.handleListen(localConn, reader, req)
		return
	}
	if strings.TrimSpace(req.Target) == "" {
		writeDialResponse(localConn, dialResponse{OK: false, Error: "missing target"})
		return
	}

	dialCtx, cancel := context.WithTimeout(b.ctx, 15*time.Second)
	defer cancel()
	tsConn, err := b.srv.Dial(dialCtx, "tcp", req.Target)
	if err != nil {
		writeDialResponse(localConn, dialResponse{OK: false, Error: err.Error()})
		return
	}
	defer tsConn.Close()

	if !writeDialResponse(localConn, dialResponse{OK: true}) {
		return
	}

	// Preserve any bytes already buffered by bufio.Reader after the request line.
	if buffered := reader.Buffered(); buffered > 0 {
		if _, err := io.CopyN(tsConn, reader, int64(buffered)); err != nil {
			return
		}
	}
	pipeBoth(localConn, tsConn)
}

// handleListen listens on this device's tailnet at req.Listen until the proxy
// connection that asked closes, forwarding each connection to req.ForwardAddr,
// which must be on loopback, so a listen never sends a stream off this computer.
func (b *Bridge) handleListen(localConn net.Conn, reader *bufio.Reader, req dialRequest) {
	host, _, err := net.SplitHostPort(req.ForwardAddr)
	if req.Listen > 65535 || err != nil || !isLoopbackHost(host) {
		writeDialResponse(localConn, dialResponse{OK: false, Error: "listen needs a port and a loopback forwardAddr"})
		return
	}
	ln, err := b.srv.Listen("tcp", fmt.Sprintf(":%d", req.Listen))
	if err != nil {
		writeDialResponse(localConn, dialResponse{OK: false, Error: err.Error()})
		return
	}
	defer ln.Close()

	resp := dialResponse{OK: true}
	statusCtx, cancel := context.WithTimeout(b.ctx, 5*time.Second)
	if ev, err := b.readStatus(statusCtx, ""); err == nil {
		resp.TailscaleIPs = ev.TailscaleIPs
		resp.DNSName = ev.DNSName
	}
	cancel()
	if !writeDialResponse(localConn, resp) {
		return
	}

	// The listen ends when the asker closes its connection or the bridge stops.
	done := make(chan struct{})
	go func() {
		_, _ = io.Copy(io.Discard, reader)
		close(done)
	}()
	go func() {
		select {
		case <-done:
		case <-b.ctx.Done():
		}
		_ = ln.Close()
		_ = localConn.Close()
	}()
	for {
		conn, err := ln.Accept()
		if err != nil {
			<-done
			return
		}
		b.wg.Add(1)
		go func(c net.Conn) {
			defer b.wg.Done()
			b.forwardTo(c, req.ForwardAddr)
		}(conn)
	}
}

func isLoopbackHost(host string) bool {
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func writeDialResponse(conn net.Conn, resp dialResponse) bool {
	payload, err := json.Marshal(resp)
	if err != nil {
		return false
	}
	payload = append(payload, '\n')
	_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
	_, err = conn.Write(payload)
	_ = conn.SetWriteDeadline(time.Time{})
	return err == nil
}

func pipeBoth(a, b net.Conn) {
	var wg sync.WaitGroup
	wg.Add(2)
	copyHalf := func(dst, src net.Conn) {
		defer wg.Done()
		_, _ = io.Copy(dst, src)
		if cw, ok := dst.(interface{ CloseWrite() error }); ok {
			_ = cw.CloseWrite()
		} else {
			_ = dst.Close()
		}
	}
	go copyHalf(a, b)
	go copyHalf(b, a)
	wg.Wait()
}

func (b *Bridge) watchStatus() {
	defer b.wg.Done()
	for {
		if b.ctx.Err() != nil {
			return
		}
		watcher, err := b.lc.WatchIPNBus(b.ctx, ipn.NotifyInitialState|ipn.NotifyInitialStatus)
		if err != nil {
			if b.ctx.Err() != nil {
				return
			}
			select {
			case <-b.ctx.Done():
				return
			case <-time.After(500 * time.Millisecond):
				continue
			}
		}
		for {
			n, err := watcher.Next()
			if err != nil {
				_ = watcher.Close()
				break
			}
			authURL := ""
			if n.BrowseToURL != nil {
				authURL = *n.BrowseToURL
			}
			ev, err := b.readStatus(b.ctx, authURL)
			if err == nil {
				b.publishStatus(ev, false)
			}
		}
	}
}

func (b *Bridge) readStatus(ctx context.Context, browseURL string) (StatusEvent, error) {
	st, err := b.lc.StatusWithoutPeers(ctx)
	if err != nil {
		return StatusEvent{}, err
	}
	b.statusMu.Lock()
	if browseURL != "" {
		b.lastAuth = browseURL
	} else if st.AuthURL != "" {
		b.lastAuth = st.AuthURL
	}
	if st.BackendState == "Running" {
		b.lastAuth = ""
	}
	authURL := b.lastAuth
	b.statusMu.Unlock()

	ev := StatusEvent{
		Event:        "status",
		BackendState: st.BackendState,
		AuthURL:      authURL,
		CertDomains:  append([]string(nil), st.CertDomains...),
		HTTPSEnabled: len(st.CertDomains) > 0,
	}
	if st.CurrentTailnet != nil {
		ev.Tailnet = st.CurrentTailnet.Name
		ev.MagicDNSEnabled = st.CurrentTailnet.MagicDNSEnabled
	}
	if st.Self != nil {
		ev.SelfName = st.Self.HostName
		ev.DNSName = strings.TrimSuffix(st.Self.DNSName, ".")
		for _, ip := range st.Self.TailscaleIPs {
			if ip.IsValid() {
				ev.TailscaleIPs = append(ev.TailscaleIPs, formatIP(ip))
			}
		}
		if st.Self.KeyExpiry != nil && !st.Self.KeyExpiry.IsZero() {
			ev.KeyExpiry = st.Self.KeyExpiry.UTC().Format(time.RFC3339)
		}
		if u, ok := st.User[st.Self.UserID]; ok {
			ev.Account = u.LoginName
		}
	}
	if len(ev.TailscaleIPs) == 0 {
		for _, ip := range st.TailscaleIPs {
			if ip.IsValid() {
				ev.TailscaleIPs = append(ev.TailscaleIPs, formatIP(ip))
			}
		}
	}
	return ev, nil
}

func formatIP(ip netip.Addr) string {
	return ip.Unmap().String()
}

func (b *Bridge) publishStatus(ev StatusEvent, force bool) {
	encoded, err := json.Marshal(ev)
	if err != nil {
		return
	}
	b.statusMu.Lock()
	same := string(encoded) == b.lastJSON
	if !same || force {
		b.lastJSON = string(encoded)
	}
	b.statusMu.Unlock()
	if !same || force {
		b.emit(ev)
	}
}
