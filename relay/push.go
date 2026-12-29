package relay

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Machines encrypt notifications to the browser that shows them (RFC 8291).
// The relay only signs them with its VAPID key (RFC 8292), which every machine
// shares because a browser subscribes to one key, and passes them on. It sees
// when a machine notifies, and never what about.

// Push services limit a message to 4096 bytes.
const maxPush = 4096

// pushHosts are the browsers' push services. A list, because the relay would
// otherwise post to any address a machine names, its own network included.
var pushHosts = []string{
	"fcm.googleapis.com",
	"jmt17.google.com",
	".push.services.mozilla.com",
	".push.apple.com",
	".notify.windows.com",
}

func pushAudience(endpoint string) (string, bool) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return "", false
	}
	for _, h := range pushHosts {
		if u.Host == h || (h[0] == '.' && strings.HasSuffix(u.Host, h)) {
			return "https://" + u.Host, true
		}
	}
	return "", false
}

// pushKey returns the relay's VAPID key, making it the first time.
func (s *store) pushKey(ctx context.Context) (*ecdsa.PrivateKey, error) {
	fresh, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	der, err := x509.MarshalECPrivateKey(fresh)
	if err != nil {
		return nil, err
	}
	if _, err := s.db.ExecContext(ctx, `INSERT INTO settings VALUES ('push_key', ?) ON CONFLICT DO NOTHING`, base64.StdEncoding.EncodeToString(der)); err != nil {
		return nil, err
	}
	kept, err := s.one(ctx, `SELECT value FROM settings WHERE name = 'push_key'`)
	if err != nil {
		return nil, err
	}
	if der, err = base64.StdEncoding.DecodeString(kept); err != nil {
		return nil, err
	}
	return x509.ParseECPrivateKey(der)
}

func publicPoint(k *ecdsa.PrivateKey) (string, error) {
	p, err := k.PublicKey.ECDH()
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(p.Bytes()), nil
}

func vapid(k *ecdsa.PrivateKey, audience, subject string, at time.Time) (string, error) {
	claims, err := json.Marshal(map[string]any{"aud": audience, "exp": at.Add(12 * time.Hour).Unix(), "sub": subject})
	if err != nil {
		return "", err
	}
	enc := base64.RawURLEncoding
	signed := enc.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`)) + "." + enc.EncodeToString(claims)
	sum := sha256.Sum256([]byte(signed))
	r, sv, err := ecdsa.Sign(rand.Reader, k, sum[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	sv.FillBytes(sig[32:])
	pub, err := publicPoint(k)
	if err != nil {
		return "", err
	}
	return "vapid t=" + signed + "." + enc.EncodeToString(sig) + ", k=" + pub, nil
}

func (s *Server) getPushKey(w http.ResponseWriter, r *http.Request, _ caller) {
	k, err := s.store.pushKey(r.Context())
	if err != nil {
		s.oops(w, err)
		return
	}
	pub, err := publicPoint(k)
	if err != nil {
		s.oops(w, err)
		return
	}
	reply(w, map[string]string{"publicKey": pub})
}

// sendPush passes one encrypted notification on. "gone" tells the machine to
// forget the subscription.
func (s *Server) sendPush(w http.ResponseWriter, r *http.Request, c caller) {
	if c.machine == "" {
		fail(w, http.StatusForbidden, "only a machine can notify")
		return
	}
	var in struct {
		Endpoint string
		Body     []byte
		TTL      int
	}
	if !body(w, r, &in) {
		return
	}
	audience, ok := pushAudience(in.Endpoint)
	if !ok || len(in.Body) == 0 || len(in.Body) > maxPush || in.TTL < 0 || in.TTL > 7*24*3600 {
		fail(w, http.StatusBadRequest, "not a browser's push address, or too large")
		return
	}
	if !s.pushes.allow(c.machine) {
		fail(w, http.StatusTooManyRequests, "too many notifications; try again in a minute")
		return
	}
	k, err := s.store.pushKey(r.Context())
	if err != nil {
		s.oops(w, err)
		return
	}
	auth, err := vapid(k, audience, "https://"+r.Host, time.Now())
	if err != nil {
		s.oops(w, err)
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, in.Endpoint, bytes.NewReader(in.Body))
	if err != nil {
		fail(w, http.StatusBadRequest, "not a browser's push address")
		return
	}
	req.Header.Set("Authorization", auth)
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("TTL", strconv.Itoa(in.TTL))
	req.Header.Set("Urgency", "high")
	res, err := s.push.Do(req)
	if err != nil {
		fail(w, http.StatusBadGateway, "the push service didn't answer")
		return
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone:
		reply(w, map[string]string{"result": "gone"})
	case res.StatusCode < 300:
		reply(w, map[string]string{"result": "sent"})
	default:
		why, _ := io.ReadAll(io.LimitReader(res.Body, 300))
		s.cfg.Log.Warn("push refused", "service", audience, "status", res.StatusCode, "reason", string(why))
		fail(w, http.StatusBadGateway, "the push service refused with status "+strconv.Itoa(res.StatusCode))
	}
}

func newPushClient() *http.Client {
	return &http.Client{
		Timeout: 10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return errors.New("push services don't redirect")
		},
	}
}
