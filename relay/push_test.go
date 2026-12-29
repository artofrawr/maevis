package relay

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"strings"
	"testing"
)

type pushService func(*http.Request) (*http.Response, error)

func (f pushService) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestPush(t *testing.T) {
	r := newRig(t)
	_, mt := r.machine(r.owner)
	_, dt := r.device(mt)

	pub := r.call("GET", "/v1/push", dt, nil, 200)["publicKey"].(string)
	if again := r.call("GET", "/v1/push", mt, nil, 200)["publicKey"]; again != pub {
		t.Fatal("the key changed, which would end every subscription")
	}

	var got *http.Request
	var sent string
	status := 201
	r.s.push.Transport = pushService(func(q *http.Request) (*http.Response, error) {
		got = q
		b, _ := io.ReadAll(q.Body)
		sent = string(b)
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader("")), Header: http.Header{}}, nil
	})
	in := map[string]any{"endpoint": "https://web.push.apple.com/abc", "body": []byte("sealed"), "ttl": 60}
	if o := r.call("POST", "/v1/push", mt, in, 200); o["result"] != "sent" {
		t.Fatal(o)
	}
	if sent != "sealed" || got.Header.Get("TTL") != "60" || got.Header.Get("Content-Encoding") != "aes128gcm" {
		t.Fatalf("sent %q with %v", sent, got.Header)
	}
	verifyVAPID(t, got.Header.Get("Authorization"), pub)

	status = 410
	if o := r.call("POST", "/v1/push", mt, in, 200); o["result"] != "gone" {
		t.Fatal(o)
	}
	status = 403
	r.call("POST", "/v1/push", mt, in, 502)

	got = nil
	r.call("POST", "/v1/push", dt, in, 403)
	for _, bad := range []string{
		"http://web.push.apple.com/a", "https://127.0.0.1/a", "https://web.push.apple.com.evil.test/a",
		"https://evilpush.apple.com/a", "https://web.push.apple.com:8443/a", "https://x@web.push.apple.com/a", "https://push.apple.com@evil.test/",
	} {
		r.call("POST", "/v1/push", mt, map[string]any{"endpoint": bad, "body": []byte("x")}, 400)
	}
	r.call("POST", "/v1/push", mt, map[string]any{"endpoint": in["endpoint"], "body": make([]byte, maxPush+1)}, 400)
	if got != nil {
		t.Fatal("a refused push was sent")
	}
}

func verifyVAPID(t *testing.T, header, pub string) {
	t.Helper()
	token, key, ok := strings.Cut(strings.TrimPrefix(header, "vapid t="), ", k=")
	if !ok || key != pub {
		t.Fatalf("header %q", header)
	}
	parts := strings.Split(token, ".")
	dec := base64.RawURLEncoding.DecodeString
	var claims struct{ Aud, Sub string }
	raw, _ := dec(parts[1])
	json.Unmarshal(raw, &claims)
	if claims.Aud != "https://web.push.apple.com" || !strings.HasPrefix(claims.Sub, "https://") {
		t.Fatalf("claims %+v", claims)
	}
	point, _ := dec(pub)
	x, y := new(big.Int).SetBytes(point[1:33]), new(big.Int).SetBytes(point[33:])
	sig, _ := dec(parts[2])
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(&ecdsa.PublicKey{Curve: elliptic.P256(), X: x, Y: y}, sum[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		t.Fatal("bad signature")
	}
}
