// Package main is the Android app's Tailscale device (docs/android.md, "Tailscale in this app"): one tsnet.Server in
// user space, built as a shared library the app loads, with no VPN slot. tailscale_jni.c is the JNI side; the app's
// TailscaleLibrary.kt is its only caller.
package main

/*
#include <stdlib.h>
*/
import "C"

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"sync"
	"time"
	"unsafe"

	// Android gives an app no netlink and no /etc/resolv.conf: this finds the phone's own addresses and its DNS server
	// without either. tsnet leaves it out unless a program asks for it.
	_ "tailscale.com/feature/androidbin"
	"tailscale.com/tsnet"
)

var (
	mu     sync.Mutex
	server *tsnet.Server
)

// status is what TailscaleLibrary.status reads; the app's kit maps it to the states the screens show.
type status struct {
	State     string `json:"state"`
	AuthURL   string `json:"authURL,omitempty"`
	IP        string `json:"ip,omitempty"`
	DNSName   string `json:"dnsName,omitempty"`
	KeyExpiry string `json:"keyExpiry,omitempty"`
	Error     string `json:"error,omitempty"`
}

//export infTailscaleStart
func infTailscaleStart(dir, hostname *C.char) *C.char {
	if err := start(C.GoString(dir), C.GoString(hostname)); err != nil {
		return C.CString(err.Error())
	}
	return nil
}

//export infTailscaleStatus
func infTailscaleStatus() *C.char {
	text, _ := json.Marshal(read())
	return C.CString(string(text))
}

//export infTailscaleProxy
func infTailscaleProxy() *C.char {
	addr, password, err := proxy()
	if err != nil {
		return nil
	}
	return C.CString(addr + "\n" + password)
}

//export infTailscaleStop
func infTailscaleStop() {
	// Held through Close: a start that came in meanwhile would open the same state folder twice.
	mu.Lock()
	defer mu.Unlock()
	if server != nil {
		_ = server.Close()
		server = nil
	}
}

//export infTailscaleFree
func infTailscaleFree(p *C.char) { C.free(unsafe.Pointer(p)) }

func start(dir, hostname string) error {
	mu.Lock()
	defer mu.Unlock()
	if server != nil {
		return nil
	}
	if dir == "" || hostname == "" {
		return errors.New("a state folder and a device name are required")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	// The ts_omit_logtail build tag compiles log upload out; this keeps it off should a later release move it.
	_ = os.Setenv("TS_NO_LOGS_NO_SUPPORT", "true")
	s := &tsnet.Server{
		Dir:      dir,
		Hostname: hostname,
		Logf:     func(string, ...any) {},
		UserLogf: func(string, ...any) {},
	}
	if err := s.Start(); err != nil {
		_ = s.Close()
		return err
	}
	server = s
	return nil
}

func read() status {
	mu.Lock()
	s := server
	mu.Unlock()
	// tsnet's own BackendState can be "Stopped" while it starts, so a device never started says "Closed".
	if s == nil {
		return status{State: "Closed"}
	}
	lc, err := s.LocalClient()
	if err != nil {
		return status{State: "Error", Error: err.Error()}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	st, err := lc.StatusWithoutPeers(ctx)
	if err != nil {
		return status{State: "Error", Error: err.Error()}
	}
	out := status{State: st.BackendState, AuthURL: st.AuthURL}
	if len(st.TailscaleIPs) > 0 {
		for _, ip := range st.TailscaleIPs {
			if ip.Is4() {
				out.IP = ip.String()
				break
			}
		}
		if out.IP == "" {
			out.IP = st.TailscaleIPs[0].String()
		}
	}
	if st.Self != nil {
		out.DNSName = st.Self.DNSName
		if st.Self.KeyExpiry != nil {
			out.KeyExpiry = st.Self.KeyExpiry.UTC().Format(time.RFC3339)
		}
	}
	return out
}

// proxy is the loopback SOCKS5 port tsnet serves onto the tailnet. Every app on a phone shares 127.0.0.1, so it takes
// the user name "tsnet" and a password made for this start, which only this app holds.
func proxy() (string, string, error) {
	mu.Lock()
	s := server
	mu.Unlock()
	if s == nil {
		return "", "", errors.New("not started")
	}
	addr, password, _, err := s.Loopback()
	return addr, password, err
}

func main() {}
