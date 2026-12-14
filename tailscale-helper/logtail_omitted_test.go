//go:build ts_omit_logtail

package main

import (
	"testing"

	"tailscale.com/feature/buildfeatures"
)

func TestLogUploadCompiledOut(t *testing.T) {
	if buildfeatures.HasLogTail {
		t.Fatal("HasLogTail must be false when built with -tags ts_omit_logtail")
	}
}
