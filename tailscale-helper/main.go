package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"
)

type command struct {
	Cmd         string `json:"cmd"`
	ID          string `json:"id,omitempty"`
	StateDir    string `json:"stateDir,omitempty"`
	Hostname    string `json:"hostname,omitempty"`
	ListenPort  int    `json:"listenPort,omitempty"`
	ForwardAddr string `json:"forwardAddr,omitempty"`
	Token       string `json:"token,omitempty"`
	ControlURL  string `json:"controlUrl,omitempty"`
	AuthKey     string `json:"authKey,omitempty"`
	Domain      string `json:"domain,omitempty"`
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--version" {
		fmt.Println("infinitary-tailscale 1.106.4")
		return
	}

	var outMu sync.Mutex
	emit := func(v any) {
		payload, err := json.Marshal(v)
		if err != nil {
			return
		}
		outMu.Lock()
		_, _ = os.Stdout.Write(append(payload, '\n'))
		outMu.Unlock()
	}

	var (
		bridgeMu sync.Mutex
		bridge   *Bridge
	)
	closeBridge := func() {
		bridgeMu.Lock()
		b := bridge
		bridge = nil
		bridgeMu.Unlock()
		if b != nil {
			_ = b.Close()
		}
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	go func() {
		<-sigCh
		closeBridge()
		os.Exit(0)
	}()

	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := scanner.Bytes()
		if len(line) == 0 {
			continue
		}
		var cmd command
		if err := json.Unmarshal(line, &cmd); err != nil {
			emit(map[string]any{"event": "error", "message": fmt.Sprintf("invalid command: %v", err)})
			continue
		}

		switch cmd.Cmd {
		case "start":
			closeBridge()
			b, err := StartBridge(StartConfig{
				StateDir:    cmd.StateDir,
				Hostname:    cmd.Hostname,
				ListenPort:  cmd.ListenPort,
				ForwardAddr: cmd.ForwardAddr,
				Token:       cmd.Token,
				ControlURL:  cmd.ControlURL,
				AuthKey:     cmd.AuthKey,
			}, emit)
			if err != nil {
				emit(map[string]any{"event": "error", "id": cmd.ID, "message": err.Error()})
				continue
			}
			bridgeMu.Lock()
			bridge = b
			bridgeMu.Unlock()
			emit(map[string]any{"event": "ready", "id": cmd.ID, "dialAddr": b.DialAddr()})

		case "cert":
			bridgeMu.Lock()
			b := bridge
			bridgeMu.Unlock()
			if b == nil {
				emit(map[string]any{"event": "cert", "id": cmd.ID, "error": "not started"})
				continue
			}
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			domain, certPEM, keyPEM, err := b.CertPair(ctx, cmd.Domain)
			cancel()
			if err != nil {
				emit(map[string]any{"event": "cert", "id": cmd.ID, "domain": domain, "error": err.Error()})
				continue
			}
			emit(map[string]any{
				"event":   "cert",
				"id":      cmd.ID,
				"domain":  domain,
				"certPem": string(certPEM),
				"keyPem":  string(keyPEM),
			})

		case "logout":
			bridgeMu.Lock()
			b := bridge
			bridgeMu.Unlock()
			if b == nil {
				emit(map[string]any{"event": "logout", "id": cmd.ID, "ok": true})
				continue
			}
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			err := b.Logout(ctx)
			cancel()
			if err != nil {
				emit(map[string]any{"event": "logout", "id": cmd.ID, "ok": false, "error": err.Error()})
				continue
			}
			emit(map[string]any{"event": "logout", "id": cmd.ID, "ok": true})

		case "stop":
			closeBridge()
			return

		default:
			emit(map[string]any{"event": "error", "id": cmd.ID, "message": fmt.Sprintf("unknown command: %s", cmd.Cmd)})
		}
	}

	closeBridge()
}
