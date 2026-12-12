package main

import (
	"errors"
	"io"
	"net"
	"os"
	"testing"
	"time"
)

func TestRentixReconnect(t *testing.T) {
	b := NewBoard()
	for i := 0; i < 2; i++ {
		a, c := net.Pipe()
		go func() { defer a.Close(); io.WriteString(a, "$J,1,40,"); io.WriteString(a, "40\r\n$J,2,4") }()
		readRentix(c, b, nil, false, time.Second)
		c.Close()
	}
	lines := b.Snapshot()["lines"].([]string)
	if len(lines) != 1 || lines[0] != "$J,1,40,40" {
		t.Fatal(lines)
	}
	b.AddRMonitor("$I")
	b.AddRMonitor("$J,1,40,40")
	if len(b.passings) != 1 {
		t.Fatal("new heat")
	}
}
func TestSilentSocket(t *testing.T) {
	a, c := net.Pipe()
	defer a.Close()
	defer c.Close()
	b := NewBoard()
	go io.WriteString(a, "garbage\r\n")
	err := readRentix(c, b, nil, false, 100*time.Millisecond)
	if !errors.Is(err, os.ErrDeadlineExceeded) || b.connected {
		t.Fatal(err)
	}
}
