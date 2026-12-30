// Package relay connects maevis devices to maevis machines without being able
// to read or alter what they say. Machines and devices both dial out to it; it
// forwards opaque Noise messages between them and stores a device list that
// only the user's own devices can sign.
package relay

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
)

// Protocol is the websocket subprotocol; its suffix is the wire version.
const Protocol = "maevis.relay.v1"

// Browsers can't set headers on a websocket, so the token travels as a second
// offered subprotocol. That keeps it out of URLs, and so out of access logs.
const tokenProtocol = "maevis.token."

type Config struct {
	// DB is the SQLite file.
	DB string
	// OwnerToken replaces the generated owner token when set.
	OwnerToken string
	// WebDir holds a built web client to serve; empty serves none.
	WebDir  string
	Version string
	Log     *slog.Logger
}

type Server struct {
	cfg   Config
	store *store
	hub   *hub
	limit *limiter
	// pushes bounds what one machine can make the relay send.
	pushes *limiter
	push   *http.Client
	ctx    context.Context
	stop   context.CancelFunc
}

// New opens the store. The returned token is non-empty only the first time.
func New(cfg Config) (*Server, string, error) {
	if cfg.Log == nil {
		cfg.Log = slog.Default()
	}
	st, err := openStore(cfg.DB)
	if err != nil {
		return nil, "", err
	}
	token, err := st.ensureOwner(context.Background(), cfg.OwnerToken)
	if err != nil {
		st.db.Close()
		return nil, "", err
	}
	ctx, stop := context.WithCancel(context.Background())
	return &Server{cfg: cfg, store: st, hub: newHub(), limit: newLimiter(), pushes: newLimiter(), push: newPushClient(), ctx: ctx, stop: stop}, token, nil
}

// RotateOwnerToken replaces the owner token. Enrolled machines and paired
// devices keep working.
func RotateOwnerToken(db string) (string, error) {
	st, err := openStore(db)
	if err != nil {
		return "", err
	}
	defer st.db.Close()
	return st.rotateOwner(context.Background())
}

// ResetDevices forgets every device and the device list. Stop the relay first.
func ResetDevices(db string) error {
	st, err := openStore(db)
	if err != nil {
		return err
	}
	defer st.db.Close()
	return st.reset(context.Background())
}

func (s *Server) Close() error {
	s.stop()
	return s.store.db.Close()
}

func (s *Server) Handler() http.Handler {
	api := http.NewServeMux()
	api.HandleFunc("GET /v1/info", func(w http.ResponseWriter, r *http.Request) {
		reply(w, map[string]any{"service": "maevis-relay", "protocol": Protocol, "version": s.cfg.Version})
	})
	api.HandleFunc("POST /v1/machines", s.enroll)
	api.HandleFunc("GET /v1/machines", s.member(s.listMachines))
	api.HandleFunc("DELETE /v1/machines/{id}", s.member(s.removeMachine))
	api.HandleFunc("POST /v1/invites", s.invite)
	api.HandleFunc("POST /v1/machine-invites", s.member(s.inviteMachine))
	api.HandleFunc("POST /v1/devices", s.join)
	api.HandleFunc("GET /v1/devices", s.member(s.listDevices))
	api.HandleFunc("DELETE /v1/devices/{id}", s.member(s.removeDevice))
	api.HandleFunc("GET /v1/roster", s.member(s.getRoster))
	api.HandleFunc("POST /v1/roster", s.member(s.postRoster))
	api.HandleFunc("GET /v1/push", s.member(s.getPushKey))
	api.HandleFunc("POST /v1/push", s.member(s.sendPush))
	api.HandleFunc("GET /v1/host", s.hostSocket)
	api.HandleFunc("GET /v1/connect", s.deviceSocket)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok\n") })
	mux.Handle("/v1/", cors(api))
	mux.Handle("/", s.web())
	return mux
}

// Any origin may call the API: it takes bearer tokens and never cookies, so a
// page can only do what a token it already holds allows.
func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("Cache-Control", "no-store")
		if r.Method == http.MethodOptions {
			h.Set("Access-Control-Allow-Headers", "authorization, content-type")
			h.Set("Access-Control-Allow-Methods", "GET, POST, DELETE")
			h.Set("Access-Control-Max-Age", "86400")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func (s *Server) oops(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errNotFound):
		fail(w, http.StatusNotFound, "not found")
	case errors.Is(err, errConflict):
		fail(w, http.StatusConflict, "the device list changed; read it again")
	case errors.Is(err, errRoster):
		fail(w, http.StatusBadRequest, err.Error())
	default:
		s.cfg.Log.Error("request failed", "err", err)
		fail(w, http.StatusInternalServerError, "internal error")
	}
}

func body(w http.ResponseWriter, r *http.Request, v any) bool { return bodyUpTo(w, r, v, 256<<10) }

func bodyUpTo(w http.ResponseWriter, r *http.Request, v any, max int64) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, max)).Decode(v); err != nil {
		fail(w, http.StatusBadRequest, "invalid body")
		return false
	}
	return true
}

func bearer(r *http.Request) string {
	t, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return ""
	}
	return strings.TrimSpace(t)
}

func validKey(k string) bool {
	b, err := base64.StdEncoding.DecodeString(k)
	return err == nil && len(b) == 32
}

func validName(n string) bool { return n != "" && len(n) <= 100 }

// guard slows token guessing. Tokens are 256 bits, so this only keeps noise
// and load down.
func (s *Server) guard(w http.ResponseWriter, r *http.Request) bool {
	if s.limit.allow(clientIP(r)) {
		return true
	}
	fail(w, http.StatusTooManyRequests, "too many attempts; try again in a minute")
	return false
}

type caller struct {
	account  string
	deviceID string // empty for a machine
	machine  string // empty for a device
	device   Device
}

// approved admits a device on the signed list. A device that only holds an
// invite's token can reach machines, but not change who else can.
func (s *Server) approved(w http.ResponseWriter, r *http.Request, c caller) bool {
	ok, err := s.store.approved(r.Context(), c.device)
	if err != nil {
		s.oops(w, err)
		return false
	}
	if !ok {
		fail(w, http.StatusForbidden, "only an approved device can do this")
	}
	return ok
}

// member admits a device or a machine of the account.
func (s *Server) member(next func(http.ResponseWriter, *http.Request, caller)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		t := bearer(r)
		if d, err := s.store.deviceByToken(r.Context(), t); err == nil {
			next(w, r, caller{account: d.account, deviceID: d.ID, device: d})
			return
		}
		if m, err := s.store.machineByToken(r.Context(), t); err == nil {
			next(w, r, caller{account: m.account, machine: m.ID})
			return
		}
		if s.guard(w, r) {
			fail(w, http.StatusUnauthorized, "unknown token")
		}
	}
}

// enroll takes the owner token, or a machine invite, which works once.
func (s *Server) enroll(w http.ResponseWriter, r *http.Request) {
	var in struct{ Name, PublicKey, Proof string }
	// Anyone can send this one, so it reads little.
	if !bodyUpTo(w, r, &in, 8<<10) {
		return
	}
	if !validName(in.Name) || !validKey(in.PublicKey) || len(in.Proof) > 100 {
		fail(w, http.StatusBadRequest, "name and publicKey are required")
		return
	}
	account, err := s.store.accountByToken(r.Context(), bearer(r))
	if err != nil {
		account, err = s.store.redeemMachineInvite(r.Context(), bearer(r))
	}
	if err != nil {
		if s.guard(w, r) {
			msg := "wrong owner token"
			if strings.HasPrefix(bearer(r), machineInvitePrefix) {
				msg = "this link was used or has expired; make a new one"
			}
			fail(w, http.StatusUnauthorized, msg)
		}
		return
	}
	m, token, err := s.store.addMachine(r.Context(), account, in.Name, in.PublicKey, in.Proof)
	if err != nil {
		s.oops(w, err)
		return
	}
	s.hub.dropMachine(m.ID) // its old token no longer works
	reply(w, map[string]any{"machine": m, "token": token})
}

func (s *Server) listMachines(w http.ResponseWriter, r *http.Request, c caller) {
	ms, err := s.store.machines(r.Context(), `WHERE account_id = ? ORDER BY created_at, id`, c.account)
	if err != nil {
		s.oops(w, err)
		return
	}
	for i := range ms {
		ms[i].Online = s.hub.online(ms[i].ID)
	}
	reply(w, map[string]any{"machines": ms})
}

// removeMachine lets an approved device remove any machine, and a machine only itself.
func (s *Server) removeMachine(w http.ResponseWriter, r *http.Request, c caller) {
	id := r.PathValue("id")
	if c.machine != "" && c.machine != id {
		fail(w, http.StatusForbidden, "a machine can only remove itself")
		return
	}
	if c.machine == "" && !s.approved(w, r, c) {
		return
	}
	if err := s.store.remove(r.Context(), "machines", c.account, id); err != nil {
		s.oops(w, err)
		return
	}
	s.hub.dropMachine(id)
	s.hub.dropDevice(machineCaller(Machine{ID: id}).ID)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) invite(w http.ResponseWriter, r *http.Request) {
	m, err := s.store.machineByToken(r.Context(), bearer(r))
	if err != nil {
		if s.guard(w, r) {
			fail(w, http.StatusUnauthorized, "unknown token")
		}
		return
	}
	code, exp, err := s.store.addInvite(r.Context(), m.account, 15*time.Minute)
	if err != nil {
		s.oops(w, err)
		return
	}
	reply(w, map[string]any{"code": code, "expiresAt": exp})
}

// inviteMachine lets an approved device add a computer. The machine still gets
// on the device list only when a device signs it.
func (s *Server) inviteMachine(w http.ResponseWriter, r *http.Request, c caller) {
	if c.machine != "" {
		fail(w, http.StatusForbidden, "only a device can add machines")
		return
	}
	if !s.approved(w, r, c) {
		return
	}
	code, exp, err := s.store.addMachineInvite(r.Context(), c.account, 15*time.Minute)
	if err != nil {
		s.oops(w, err)
		return
	}
	reply(w, map[string]any{"code": code, "expiresAt": exp})
}

func (s *Server) join(w http.ResponseWriter, r *http.Request) {
	var in struct{ Invite, Name, PublicKey, SignKey, Proof string }
	// Anyone can send this one, so it reads little.
	if !bodyUpTo(w, r, &in, 8<<10) {
		return
	}
	if !validName(in.Name) || !validKey(in.PublicKey) || !validKey(in.SignKey) {
		fail(w, http.StatusBadRequest, "name, publicKey and signKey are required")
		return
	}
	d, token, err := s.store.redeemInvite(r.Context(), in.Invite, Device{Name: in.Name, PublicKey: in.PublicKey, SignKey: in.SignKey}, in.Proof)
	if errors.Is(err, errNotFound) {
		if s.guard(w, r) {
			fail(w, http.StatusUnauthorized, "this pairing link was used or has expired")
		}
		return
	}
	if errors.Is(err, errProof) {
		if s.guard(w, r) {
			fail(w, http.StatusForbidden, "this device is already known here; update maevis on it and try again")
		}
		return
	}
	if err != nil {
		s.oops(w, err)
		return
	}
	reply(w, map[string]any{"device": d, "token": token})
}

func (s *Server) listDevices(w http.ResponseWriter, r *http.Request, c caller) {
	ds, err := s.store.devices(r.Context(), `WHERE account_id = ? ORDER BY created_at, id`, c.account)
	if err != nil {
		s.oops(w, err)
		return
	}
	reply(w, map[string]any{"devices": ds, "current": c.deviceID})
}

// removeDevice lets an approved device remove any device, and others only
// themselves. Open invites end too: the removed device may hold one.
func (s *Server) removeDevice(w http.ResponseWriter, r *http.Request, c caller) {
	id := r.PathValue("id")
	if c.machine != "" {
		fail(w, http.StatusForbidden, "only a device can remove devices")
		return
	}
	if c.deviceID != id && !s.approved(w, r, c) {
		return
	}
	if err := s.store.remove(r.Context(), "devices", c.account, id); err != nil {
		s.oops(w, err)
		return
	}
	s.hub.dropDevice(id)
	if err := s.store.dropInvites(r.Context(), c.account); err != nil {
		s.oops(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) getRoster(w http.ResponseWriter, r *http.Request, c caller) {
	from, _ := strconv.Atoi(r.URL.Query().Get("from"))
	es, err := s.store.roster(r.Context(), c.account, from)
	if err != nil {
		s.oops(w, err)
		return
	}
	reply(w, map[string]any{"from": from, "entries": es})
}

func (s *Server) postRoster(w http.ResponseWriter, r *http.Request, c caller) {
	if c.deviceID == "" {
		fail(w, http.StatusForbidden, "only a device can sign the device list")
		return
	}
	var in struct {
		At      int
		Entries []json.RawMessage
	}
	if !body(w, r, &in) {
		return
	}
	if len(in.Entries) == 0 || len(in.Entries) > 64 {
		fail(w, http.StatusBadRequest, "1 to 64 entries")
		return
	}
	if err := s.store.appendRoster(r.Context(), c.account, in.At, in.Entries); err != nil {
		s.oops(w, err)
		return
	}
	s.hub.rosterChanged(c.account)
	w.WriteHeader(http.StatusNoContent)
}

func socketToken(r *http.Request) string {
	for _, h := range r.Header.Values("Sec-WebSocket-Protocol") {
		for p := range strings.SplitSeq(h, ",") {
			if t, ok := strings.CutPrefix(strings.TrimSpace(p), tokenProtocol); ok {
				return t
			}
		}
	}
	return bearer(r)
}

func accept(w http.ResponseWriter, r *http.Request) (*websocket.Conn, bool) {
	// The token authorizes the socket, so its origin adds nothing. Ciphertext
	// doesn't compress.
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols: []string{Protocol}, InsecureSkipVerify: true, CompressionMode: websocket.CompressionDisabled,
	})
	return ws, err == nil
}

func (s *Server) hostSocket(w http.ResponseWriter, r *http.Request) {
	m, err := s.store.machineByToken(r.Context(), socketToken(r))
	if err != nil {
		if s.guard(w, r) {
			fail(w, http.StatusUnauthorized, "unknown machine")
		}
		return
	}
	ws, ok := accept(w, r)
	if !ok {
		return
	}
	s.cfg.Log.Info("machine connected", "machine", m.ID)
	s.store.touch(s.ctx, "machines", m.ID)
	err = s.hub.serveMachine(s.ctx, m, ws)
	s.store.touch(context.Background(), "machines", m.ID)
	s.cfg.Log.Info("machine disconnected", "machine", m.ID, "err", err)
}

func machineCaller(m Machine) Device { return Device{ID: "machine:" + m.ID, account: m.account} }

func (s *Server) deviceSocket(w http.ResponseWriter, r *http.Request) {
	d, err := s.store.deviceByToken(r.Context(), socketToken(r))
	if err != nil {
		// A machine can open a channel to another one. The other machine decides
		// whether it knows the key.
		if m, err := s.store.machineByToken(r.Context(), socketToken(r)); err == nil {
			if ws, ok := accept(w, r); ok {
				s.hub.serveDevice(s.ctx, machineCaller(m), r.URL.Query().Get("machine"), ws)
			}
			return
		}
		if !s.guard(w, r) {
			return
		}
		// A browser can't see the status of a refused upgrade, so an unknown
		// device is told with a close code instead.
		if ws, ok := accept(w, r); ok {
			ws.Close(closeRevoked, "unknown device")
		}
		return
	}
	ws, ok := accept(w, r)
	if !ok {
		return
	}
	s.store.touch(s.ctx, "devices", d.ID)
	s.hub.serveDevice(s.ctx, d, r.URL.Query().Get("machine"), ws)
}

// web serves the built web client, falling back to its index for app routes.
func (s *Server) web() http.Handler {
	if s.cfg.WebDir == "" {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/" {
				http.NotFound(w, r)
				return
			}
			io.WriteString(w, "maevis relay\n")
		})
	}
	files := http.FileServer(http.Dir(s.cfg.WebDir))
	// The page has to know that no maevis server answers on this origin.
	const marker = `<head><meta name="maevis-host" content="relay">`
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := path.Clean("/" + r.URL.Path)
		if strings.HasSuffix(p, ".map") {
			http.NotFound(w, r)
			return
		}
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		st, err := os.Stat(filepath.Join(s.cfg.WebDir, filepath.FromSlash(p)))
		if err != nil || (st.IsDir() && p != "/") {
			if path.Ext(p) != "" {
				http.NotFound(w, r)
				return
			}
			p = "/"
		}
		if strings.HasPrefix(p, "/assets/") {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		if p == "/" {
			page, err := os.ReadFile(filepath.Join(s.cfg.WebDir, "index.html"))
			if err != nil {
				http.Error(w, "The web client is missing.", http.StatusNotFound)
				return
			}
			h.Set("Content-Type", "text/html; charset=utf-8")
			io.WriteString(w, strings.Replace(string(page), "<head>", marker, 1))
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = p
		files.ServeHTTP(w, r2)
	})
}
