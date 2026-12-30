package relay

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

type rig struct {
	t     *testing.T
	s     *Server
	url   string
	owner string
}

func newRig(t *testing.T) *rig {
	t.Helper()
	web := t.TempDir()
	os.WriteFile(filepath.Join(web, "index.html"), []byte("app"), 0o600)
	os.WriteFile(filepath.Join(web, "x.js.map"), []byte("map"), 0o600)
	s, owner, err := New(Config{DB: filepath.Join(t.TempDir(), "relay.db"), WebDir: web, Log: slog.New(slog.DiscardHandler)})
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(s.Handler())
	t.Cleanup(func() { s.Close(); srv.Close() })
	return &rig{t, s, srv.URL, owner}
}

func key() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.StdEncoding.EncodeToString(b)
}

func (r *rig) call(method, path, token string, in any, want int) map[string]any {
	r.t.Helper()
	b, _ := json.Marshal(in)
	req, _ := http.NewRequest(method, r.url+path, bytes.NewReader(b))
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		r.t.Fatalf("%s %s: got %d %s, want %d", method, path, res.StatusCode, raw, want)
	}
	var out map[string]any
	json.Unmarshal(raw, &out)
	return out
}

func (r *rig) machine(owner string) (id, token string) {
	r.t.Helper()
	o := r.call("POST", "/v1/machines", owner, map[string]string{"name": "mac", "publicKey": key()}, 200)
	return o["machine"].(map[string]any)["id"].(string), o["token"].(string)
}

func (r *rig) device(machineToken string) (id, token string) {
	r.t.Helper()
	p := newPhone()
	r.join(p, machineToken)
	return p.id, p.token
}

// phone is a device with real keys, so it can sign the device list.
type phone struct {
	key, id, token string
	priv           ed25519.PrivateKey
}

func newPhone() *phone {
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	return &phone{key: key(), priv: priv}
}

func (p *phone) signKey() string {
	return base64.StdEncoding.EncodeToString(p.priv.Public().(ed25519.PublicKey))
}

func (p *phone) add() map[string]any {
	return map[string]any{"type": "add-device", "key": p.key, "signKey": p.signKey(), "name": "phone"}
}

func (r *rig) join(p *phone, machineToken string) {
	r.t.Helper()
	code := r.call("POST", "/v1/invites", machineToken, nil, 200)["code"].(string)
	o := r.call("POST", "/v1/devices", "", map[string]string{"invite": code, "name": "phone", "publicKey": p.key, "signKey": p.signKey()}, 200)
	p.id, p.token = o["device"].(map[string]any)["id"].(string), o["token"].(string)
}

// list signs entries the way the clients do.
type list struct {
	n    int
	hash string
}

func (l *list) sign(p *phone, action map[string]any) map[string]string {
	b, _ := json.Marshal(map[string]any{"v": 1, "seq": l.n, "prev": l.hash, "by": p.signKey(), "at": 1, "action": action})
	h := sha256.Sum256(b)
	l.n, l.hash = l.n+1, base64.StdEncoding.EncodeToString(h[:])
	return map[string]string{"body": base64.StdEncoding.EncodeToString(b), "sig": base64.StdEncoding.EncodeToString(ed25519.Sign(p.priv, append([]byte(rosterDomain), b...)))}
}

func (r *rig) dial(path, token string) *websocket.Conn {
	r.t.Helper()
	ws, _, err := websocket.Dial(context.Background(), r.url+path, &websocket.DialOptions{Subprotocols: []string{Protocol, tokenProtocol + token}})
	if err != nil {
		r.t.Fatal(err)
	}
	if ws.Subprotocol() != Protocol {
		r.t.Fatalf("subprotocol %q", ws.Subprotocol())
	}
	ws.SetReadLimit(1 << 20)
	r.t.Cleanup(func() { ws.CloseNow() })
	return ws
}

func (r *rig) host(id, token string) *websocket.Conn {
	r.t.Helper()
	ws := r.dial("/v1/host", token)
	r.until(func() bool { return r.s.hub.online(id) })
	return ws
}

func (r *rig) until(ok func() bool) {
	r.t.Helper()
	for range 500 {
		if ok() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	r.t.Fatal("timed out")
}

func read(t *testing.T, ws *websocket.Conn) []byte {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, b, err := ws.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func closed(t *testing.T, ws *websocket.Conn) websocket.StatusCode {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		if _, _, err := ws.Read(ctx); err != nil {
			return websocket.CloseStatus(err)
		}
	}
}

func send(t *testing.T, ws *websocket.Conn, b []byte) {
	t.Helper()
	if err := ws.Write(context.Background(), websocket.MessageBinary, b); err != nil {
		t.Fatal(err)
	}
}

func TestForwarding(t *testing.T) {
	r := newRig(t)
	mid, mt := r.machine(r.owner)
	host := r.host(mid, mt)
	did, dt := r.device(mt)
	a, b := r.dial("/v1/connect?machine="+mid, dt), (*websocket.Conn)(nil)
	open := read(t, host)
	if open[0] != opOpen || !bytes.Contains(open[5:], []byte(did)) {
		t.Fatalf("open frame %q", open)
	}
	ida := binary.BigEndian.Uint32(open[1:])
	b = r.dial("/v1/connect?machine="+mid, dt)
	idb := binary.BigEndian.Uint32(read(t, host)[1:])
	if ida == idb {
		t.Fatal("channels share an id")
	}
	send(t, a, []byte("from a"))
	if got := read(t, host); !bytes.Equal(got, frame(opData, ida, []byte("from a"))) {
		t.Fatalf("host got %q", got)
	}
	send(t, host, frame(opData, idb, []byte("to b")))
	send(t, host, frame(opData, ida, []byte("to a")))
	if g := read(t, a); string(g) != "to a" {
		t.Fatalf("a got %q", g)
	}
	if g := read(t, b); string(g) != "to b" {
		t.Fatalf("b got %q", g)
	}
	b.Close(websocket.StatusNormalClosure, "")
	if g := read(t, host); !bytes.Equal(g, frame(opClose, idb, nil)) {
		t.Fatalf("host got %q", g)
	}
	host.CloseNow()
	if c := closed(t, a); c != closeOffline {
		t.Fatalf("close code %d", c)
	}
	if c := closed(t, r.dial("/v1/connect?machine="+mid, dt)); c != closeOffline {
		t.Fatalf("offline close code %d", c)
	}
}

func TestLastMessageArrivesBeforeClose(t *testing.T) {
	r := newRig(t)
	mid, mt := r.machine(r.owner)
	host := r.host(mid, mt)
	_, dt := r.device(mt)
	for range 50 {
		d := r.dial("/v1/connect?machine="+mid, dt)
		id := binary.BigEndian.Uint32(read(t, host)[1:])
		send(t, host, frame(opData, id, []byte("why")))
		send(t, host, frame(opClose, id, []byte("done")))
		if g := read(t, d); string(g) != "why" {
			t.Fatalf("got %q", g)
		}
		if c := closed(t, d); c != websocket.StatusNormalClosure {
			t.Fatalf("close code %d", c)
		}
		if g := read(t, host); g[0] != opClose {
			t.Fatalf("host got %q", g)
		}
	}
}

func TestAccess(t *testing.T) {
	r := newRig(t)
	r.call("POST", "/v1/machines", "nope", map[string]string{"name": "x", "publicKey": key()}, 401)
	r.call("POST", "/v1/machines", r.owner, map[string]string{"name": "x", "publicKey": "short"}, 400)
	r.call("GET", "/v1/machines", r.owner, nil, 401)
	mid, mt := r.machine(r.owner)
	mid2, _ := r.machine(r.owner)
	did, dt := r.device(mt)
	r.call("DELETE", "/v1/machines/"+mid2, mt, nil, 403)
	r.call("DELETE", "/v1/devices/"+did, mt, nil, 403)
	r.call("POST", "/v1/invites", dt, nil, 401)
	r.call("POST", "/v1/roster", mt, map[string]any{"at": 0, "entries": []any{"x"}}, 403)
	// An invite works once.
	code := r.call("POST", "/v1/invites", mt, nil, 200)["code"].(string)
	in := map[string]string{"invite": code, "name": "p", "publicKey": key(), "signKey": key()}
	r.call("POST", "/v1/devices", "", in, 200)
	r.call("POST", "/v1/devices", "", in, 401)

	// Another account sees and reaches nothing here.
	if _, err := r.s.store.db.Exec(`INSERT INTO accounts VALUES ('other', ?, 0)`, hashSecret("other")); err != nil {
		t.Fatal(err)
	}
	_, mt3 := r.machine("other")
	p3 := newPhone()
	r.join(p3, mt3)
	dt3 := p3.token
	r.call("POST", "/v1/roster", dt3, map[string]any{"at": 0, "entries": []any{(&list{}).sign(p3, p3.add())}}, 204)
	r.host(mid, mt)
	if n := len(r.call("GET", "/v1/machines", dt3, nil, 200)["machines"].([]any)); n != 1 {
		t.Fatalf("other account sees %d machines", n)
	}
	r.call("DELETE", "/v1/machines/"+mid, dt3, nil, 404)
	r.call("DELETE", "/v1/devices/"+did, dt3, nil, 404)
	if c := closed(t, r.dial("/v1/connect?machine="+mid, dt3)); c != closeOffline {
		t.Fatalf("cross-account connect: %d", c)
	}
}

func TestRemoval(t *testing.T) {
	r := newRig(t)
	mid, mt := r.machine(r.owner)
	host := r.host(mid, mt)
	did, dt := r.device(mt)
	owner := newPhone()
	r.join(owner, mt)
	dt2 := owner.token
	r.call("POST", "/v1/roster", dt2, map[string]any{"at": 0, "entries": []any{(&list{}).sign(owner, owner.add())}}, 204)
	if g := read(t, host); g[0] != opRoster {
		t.Fatalf("host got %q", g)
	}
	a := r.dial("/v1/connect?machine="+mid, dt)
	read(t, host)
	open := r.call("POST", "/v1/invites", mt, nil, 200)["code"]
	r.call("DELETE", "/v1/devices/"+did, dt2, nil, 204)
	// The removed device may have made this one.
	r.call("POST", "/v1/devices", "", map[string]any{"invite": open, "name": "p", "publicKey": key(), "signKey": key()}, 401)
	if c := closed(t, a); c != closeRevoked {
		t.Fatalf("close code %d", c)
	}
	r.call("GET", "/v1/machines", dt, nil, 401)
	if c := closed(t, r.dial("/v1/connect?machine="+mid, dt)); c != closeRevoked {
		t.Fatalf("removed device: %d", c)
	}
	r.call("DELETE", "/v1/machines/"+mid, dt2, nil, 204)
	if c := closed(t, host); c != closeRevoked {
		t.Fatalf("machine close code %d", c)
	}
}

func TestRoster(t *testing.T) {
	r := newRig(t)
	mid, mt := r.machine(r.owner)
	host := r.host(mid, mt)
	p := newPhone()
	r.join(p, mt)
	dt, l := p.token, &list{}
	first, _ := json.Marshal(map[string]any{"at": 0, "entries": []any{l.sign(p, p.add())}})
	var wg sync.WaitGroup
	codes := make(chan int, 8)
	for range 8 {
		wg.Go(func() {
			req, _ := http.NewRequest("POST", r.url+"/v1/roster", bytes.NewReader(first))
			req.Header.Set("Authorization", "Bearer "+dt)
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Error(err)
				return
			}
			res.Body.Close()
			codes <- res.StatusCode
		})
	}
	wg.Wait()
	close(codes)
	won := 0
	for c := range codes {
		if c == 204 {
			won++
		} else if c != 409 {
			t.Fatalf("status %d", c)
		}
	}
	if won != 1 {
		t.Fatalf("%d writers won", won)
	}
	if g := read(t, host); g[0] != opRoster {
		t.Fatalf("host got %q", g)
	}
	mac := map[string]any{"type": "add-machine", "id": mid, "key": key(), "name": "mac"}
	more := []any{l.sign(p, mac), l.sign(p, map[string]any{"type": "remove-machine", "id": mid})}
	r.call("POST", "/v1/roster", dt, map[string]any{"at": 1, "entries": more}, 204)
	if es := r.call("GET", "/v1/roster?from=1", mt, nil, 200)["entries"].([]any); len(es) != 2 || es[0].(map[string]any)["body"] != more[0].(map[string]string)["body"] {
		t.Fatalf("entries %v", es)
	}
}

func TestMachineTakeoverAndReenroll(t *testing.T) {
	r := newRig(t)
	k := key()
	in := map[string]string{"name": "mac", "publicKey": k}
	o := r.call("POST", "/v1/machines", r.owner, in, 200)
	mid, mt := o["machine"].(map[string]any)["id"].(string), o["token"].(string)
	first := r.host(mid, mt)
	second := r.dial("/v1/host", mt)
	if c := closed(t, first); c != websocket.StatusPolicyViolation {
		t.Fatalf("first close %d", c)
	}
	_, dt := r.device(mt)
	r.dial("/v1/connect?machine="+mid, dt)
	if g := read(t, second); g[0] != opOpen {
		t.Fatalf("second got %q", g)
	}
	o = r.call("POST", "/v1/machines", r.owner, in, 200)
	if o["machine"].(map[string]any)["id"] != mid {
		t.Fatal("re-enrolling changed the id")
	}
	r.call("POST", "/v1/invites", mt, nil, 401)
}

func TestSlowDeviceDoesNotBlockOthers(t *testing.T) {
	r := newRig(t)
	mid, mt := r.machine(r.owner)
	host := r.host(mid, mt)
	_, dt := r.device(mt)
	r.dial("/v1/connect?machine="+mid, dt) // never reads
	slow := binary.BigEndian.Uint32(read(t, host)[1:])
	fast := r.dial("/v1/connect?machine="+mid, dt)
	fastID := binary.BigEndian.Uint32(read(t, host)[1:])
	chunk := make([]byte, 64<<10)
	for range queueBytes/len(chunk) + 200 {
		send(t, host, frame(opData, slow, chunk))
	}
	send(t, host, frame(opData, fastID, []byte("hi")))
	if g := read(t, fast); string(g) != "hi" {
		t.Fatalf("got %d bytes", len(g))
	}
}

func TestLimitsAndWeb(t *testing.T) {
	r := newRig(t)
	for range failuresPerMinute {
		r.call("GET", "/v1/machines", "bad", nil, 401)
	}
	r.call("GET", "/v1/machines", "bad", nil, 429)
	_, mt := r.machine(r.owner)
	r.call("GET", "/v1/machines", mt, nil, 200) // valid tokens are never limited
	get := func(p string) (int, string) {
		res, err := http.Get(r.url + p)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b)
	}
	for p, want := range map[string]int{"/": 200, "/thread/1": 200, "/nope.js": 404, "/x.js.map": 404, "/../relay.db": 404} {
		if c, b := get(p); c != want || (want == 200 && b != "app") {
			t.Fatalf("%s: %d %q", p, c, b)
		}
	}
}

func TestOwnerToken(t *testing.T) {
	db := filepath.Join(t.TempDir(), "relay.db")
	s, first, err := New(Config{DB: db})
	if err != nil || first == "" {
		t.Fatal(first, err)
	}
	s.Close()
	s, again, err := New(Config{DB: db})
	if err != nil || again != "" {
		t.Fatal("token shown twice", err)
	}
	s.Close()
	next, err := RotateOwnerToken(db)
	if err != nil {
		t.Fatal(err)
	}
	s, _, _ = New(Config{DB: db})
	defer s.Close()
	if _, err := s.store.accountByToken(context.Background(), first); err == nil {
		t.Fatal("old token still works")
	}
	if _, err := s.store.accountByToken(context.Background(), next); err != nil {
		t.Fatal(err)
	}
}

// A device that only holds an invite's token must not be able to damage the
// list, remove others or take their place.
func TestUnapprovedDevice(t *testing.T) {
	r := newRig(t)
	mid, mt := r.machine(r.owner)
	owner, guest := newPhone(), newPhone()
	r.join(owner, mt)
	l := &list{}
	r.call("POST", "/v1/roster", owner.token, map[string]any{"at": 0, "entries": []any{l.sign(owner, owner.add())}}, 204)
	r.join(guest, mt)

	unlisted := func() *list { c := *l; return &c }
	forged := unlisted().sign(owner, guest.add())
	forged["sig"] = unlisted().sign(guest, guest.add())["sig"]
	for name, e := range map[string]any{
		"junk":         map[string]any{"junk": 1},
		"null":         nil,
		"own approval": unlisted().sign(guest, guest.add()),
		"forged":       forged,
		"wrong place":  (&list{}).sign(owner, guest.add()),
		"other case":   map[string]any{"BODY": forged["body"], "SIG": forged["sig"]},
		"last device":  unlisted().sign(owner, map[string]any{"type": "remove-device", "key": owner.key}),
		"unknown kind": unlisted().sign(owner, map[string]any{"type": "x"}),
	} {
		t.Log(name)
		r.call("POST", "/v1/roster", guest.token, map[string]any{"at": 1, "entries": []any{e}}, 400)
	}
	r.call("DELETE", "/v1/devices/"+owner.id, guest.token, nil, 403)
	r.call("DELETE", "/v1/machines/"+mid, guest.token, nil, 403)

	// The owner's keys are public to other devices, but not their private halves.
	join := func(p *phone, signer *phone, want int) {
		t.Helper()
		code := r.call("POST", "/v1/invites", mt, nil, 200)["code"].(string)
		proof := ed25519.Sign(signer.priv, []byte(joinDomain+code+"\n"+p.key))
		r.call("POST", "/v1/devices", "", map[string]string{"invite": code, "name": "p", "publicKey": p.key, "signKey": p.signKey(), "proof": base64.StdEncoding.EncodeToString(proof)}, want)
	}
	join(owner, guest, 403)
	r.call("GET", "/v1/machines", owner.token, nil, 200)
	join(&phone{key: owner.key, priv: guest.priv}, guest, 403)
	join(owner, owner, 200)

	r.call("DELETE", "/v1/devices/"+guest.id, guest.token, nil, 204)
}

func TestMachineInvite(t *testing.T) {
	r := newRig(t)
	_, mt := r.machine(r.owner)
	p := newPhone()
	r.join(p, mt)
	r.call("POST", "/v1/machine-invites", mt, nil, 403)
	r.call("POST", "/v1/machine-invites", p.token, nil, 403) // not approved yet
	r.call("POST", "/v1/roster", p.token, map[string]any{"at": 0, "entries": []any{(&list{}).sign(p, p.add())}}, 204)
	code := r.call("POST", "/v1/machine-invites", p.token, nil, 200)["code"].(string)
	in := map[string]string{"name": "linux", "publicKey": key(), "proof": "p"}
	r.call("POST", "/v1/devices", "", map[string]string{"invite": code, "name": "x", "publicKey": key(), "signKey": key()}, 401)
	r.call("POST", "/v1/machines", code, map[string]string{"name": "", "publicKey": key()}, 400) // doesn't use it up
	r.call("POST", "/v1/machines", code, in, 200)
	r.call("POST", "/v1/machines", code, in, 401)
	ms := r.call("GET", "/v1/machines", p.token, nil, 200)["machines"].([]any)
	proofs := map[any]any{}
	for _, m := range ms {
		proofs[m.(map[string]any)["name"]] = m.(map[string]any)["proof"]
	}
	if len(proofs) != 2 || proofs["linux"] != "p" || proofs["mac"] != nil {
		t.Fatalf("proofs: %v", proofs)
	}
	// Removing a device ends the invites it may hold.
	code = r.call("POST", "/v1/machine-invites", p.token, nil, 200)["code"].(string)
	did, _ := r.device(mt)
	r.call("DELETE", "/v1/devices/"+did, p.token, nil, 204)
	r.call("POST", "/v1/machines", code, in, 401)
}
