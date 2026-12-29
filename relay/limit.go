package relay

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	failuresPerMinute = 30
	maxTracked        = 10_000
)

// limiter counts failed attempts per address in one-minute windows.
type limiter struct {
	mu    sync.Mutex
	since time.Time
	seen  map[string]int
}

func newLimiter() *limiter { return &limiter{since: time.Now(), seen: map[string]int{}} }

func (l *limiter) allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if time.Since(l.since) > time.Minute || len(l.seen) >= maxTracked {
		l.since, l.seen = time.Now(), map[string]int{}
	}
	l.seen[ip]++
	return l.seen[ip] <= failuresPerMinute
}

// clientIP trusts a forwarded address only from a private peer, which is where
// a reverse proxy in front of the relay connects from.
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if ip := net.ParseIP(host); ip != nil && (ip.IsPrivate() || ip.IsLoopback()) {
		if f := r.Header.Get("X-Forwarded-For"); f != "" {
			parts := strings.Split(f, ",")
			return strings.TrimSpace(parts[len(parts)-1])
		}
	}
	return host
}
