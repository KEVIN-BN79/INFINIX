package network

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

// Plain HTTP on the HTTPS panel port has to get an answer a reverse proxy accepts.
func TestAutoHttpsConnAnswersPlainHTTP(t *testing.T) {
	inner, err := (&net.ListenConfig{}).Listen(context.Background(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	listener := NewAutoHttpsListener(inner)
	defer listener.Close()
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			_, _ = conn.Read(make([]byte, 1))
		}
	}()

	for _, tc := range []struct {
		name, headers, location, body string
		status                        int
	}{
		{name: "browser", status: http.StatusTemporaryRedirect, location: "https://panel.example.com/base/"},
		{name: "proxy already on https", headers: "X-Forwarded-Proto: https\r\n", status: http.StatusBadGateway, body: "proxy_pass"},
		{name: "proxy with large cookies", headers: "Cookie: " + strings.Repeat("a", 4000) + "\r\n", status: http.StatusTemporaryRedirect, location: "https://panel.example.com/base/"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conn, err := (&net.Dialer{}).DialContext(context.Background(), "tcp", listener.Addr().String())
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
			if _, err := io.WriteString(conn, "GET /base/ HTTP/1.1\r\nHost: panel.example.com\r\n"+tc.headers+"\r\n"); err != nil {
				t.Fatal(err)
			}
			raw, err := io.ReadAll(conn)
			if err != nil {
				t.Fatal(err)
			}
			if !strings.HasPrefix(string(raw), "HTTP/1.1 ") {
				t.Fatalf("status line = %.40q, want HTTP/1.1", raw)
			}
			resp, err := http.ReadResponse(bufio.NewReader(strings.NewReader(string(raw))), nil)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			body, _ := io.ReadAll(resp.Body)
			if resp.StatusCode != tc.status || resp.Header.Get("Location") != tc.location || !strings.Contains(string(body), tc.body) {
				t.Errorf("got %d Location %q body %q", resp.StatusCode, resp.Header.Get("Location"), body)
			}
		})
	}
}
