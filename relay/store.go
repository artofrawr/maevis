package relay

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	_ "modernc.org/sqlite"
)

var (
	errNotFound = errors.New("not found")
	errConflict = errors.New("conflict")
	errProof    = errors.New("no proof of the device's key")
)

const joinDomain = "maevis join v1\n"

const schema = `
CREATE TABLE IF NOT EXISTS accounts (
	id         TEXT PRIMARY KEY,
	token_hash TEXT NOT NULL UNIQUE,
	created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS machines (
	id         TEXT PRIMARY KEY,
	account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
	name       TEXT NOT NULL,
	public_key TEXT NOT NULL,
	token_hash TEXT NOT NULL UNIQUE,
	created_at INTEGER NOT NULL,
	last_seen  INTEGER NOT NULL,
	UNIQUE (account_id, public_key)
);
CREATE TABLE IF NOT EXISTS devices (
	id         TEXT PRIMARY KEY,
	account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
	name       TEXT NOT NULL,
	public_key TEXT NOT NULL,
	sign_key   TEXT NOT NULL,
	token_hash TEXT NOT NULL UNIQUE,
	created_at INTEGER NOT NULL,
	last_seen  INTEGER NOT NULL,
	UNIQUE (account_id, public_key)
);
CREATE TABLE IF NOT EXISTS invites (
	code_hash  TEXT PRIMARY KEY,
	account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
	expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS machine_invites (
	code_hash  TEXT PRIMARY KEY,
	account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
	expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS machine_proofs (
	machine_id TEXT PRIMARY KEY REFERENCES machines ON DELETE CASCADE,
	proof      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS roster (
	account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
	seq        INTEGER NOT NULL,
	entry      TEXT NOT NULL,
	PRIMARY KEY (account_id, seq)
);
CREATE TABLE IF NOT EXISTS settings (
	name  TEXT PRIMARY KEY,
	value TEXT NOT NULL
);`

type store struct{ db *sql.DB }

func openStore(path string) (*store, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	// One writer keeps every read-then-write transaction serial.
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	return &store{db}, nil
}

func newSecret(prefix string) string {
	b := make([]byte, 32)
	rand.Read(b)
	return prefix + base64.RawURLEncoding.EncodeToString(b)
}

func newID() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func hashSecret(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

func now() int64 { return time.Now().Unix() }

// EnsureOwner returns the owner account. The token is only non-empty when the
// account was just created.
func (s *store) ensureOwner(ctx context.Context, preset string) (token string, err error) {
	var n int
	if err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM accounts`).Scan(&n); err != nil {
		return "", err
	}
	if n > 0 {
		if preset != "" {
			_, err = s.db.ExecContext(ctx, `UPDATE accounts SET token_hash = ?`, hashSecret(preset))
		}
		return "", err
	}
	token = preset
	if token == "" {
		token = newSecret("mvo_")
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO accounts VALUES (?, ?, ?)`, newID(), hashSecret(token), now())
	return token, err
}

func (s *store) rotateOwner(ctx context.Context) (string, error) {
	if _, err := s.ensureOwner(ctx, ""); err != nil {
		return "", err
	}
	token := newSecret("mvo_")
	_, err := s.db.ExecContext(ctx, `UPDATE accounts SET token_hash = ?`, hashSecret(token))
	return token, err
}

func (s *store) accountByToken(ctx context.Context, token string) (string, error) {
	return s.one(ctx, `SELECT id FROM accounts WHERE token_hash = ?`, hashSecret(token))
}

func (s *store) one(ctx context.Context, q string, args ...any) (string, error) {
	var v string
	err := s.db.QueryRowContext(ctx, q, args...).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errNotFound
	}
	return v, err
}

// Machine is a computer running the maevis host server.
type Machine struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	PublicKey string `json:"publicKey"`
	CreatedAt int64  `json:"createdAt"`
	LastSeen  int64  `json:"lastSeen"`
	Online    bool   `json:"online"`
	// Shows the device whose join link this machine used that it did.
	Proof   string `json:"proof,omitempty"`
	account string
}

// Device is a phone, desktop or browser.
type Device struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	PublicKey string `json:"publicKey"`
	SignKey   string `json:"signKey"`
	CreatedAt int64  `json:"createdAt"`
	LastSeen  int64  `json:"lastSeen"`
	account   string
}

// addMachine enrolls a machine. Enrolling the same key again rotates its
// token and keeps its id, so a machine that lost its token can rejoin.
func (s *store) addMachine(ctx context.Context, account, name, key, proof string) (Machine, string, error) {
	token := newSecret("mvm_")
	m := Machine{ID: newID(), Name: name, PublicKey: key, CreatedAt: now(), LastSeen: now(), account: account}
	err := s.db.QueryRowContext(ctx, `INSERT INTO machines VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (account_id, public_key) DO UPDATE SET name = excluded.name, token_hash = excluded.token_hash
		RETURNING id, created_at`, m.ID, account, name, key, hashSecret(token), m.CreatedAt, m.LastSeen).Scan(&m.ID, &m.CreatedAt)
	if err == nil {
		_, err = s.db.ExecContext(ctx, `INSERT INTO machine_proofs VALUES (?, ?)
			ON CONFLICT (machine_id) DO UPDATE SET proof = excluded.proof`, m.ID, proof)
	}
	return m, token, err
}

const machineInvitePrefix = "mvj_"

// addMachineInvite lets one new machine enroll without the owner token.
func (s *store) addMachineInvite(ctx context.Context, account string, ttl time.Duration) (string, int64, error) {
	s.db.ExecContext(ctx, `DELETE FROM machine_invites WHERE expires_at < ?`, now())
	code, exp := newSecret(machineInvitePrefix), time.Now().Add(ttl).Unix()
	_, err := s.db.ExecContext(ctx, `INSERT INTO machine_invites VALUES (?, ?, ?)`, hashSecret(code), account, exp)
	return code, exp, err
}

func (s *store) redeemMachineInvite(ctx context.Context, code string) (string, error) {
	return s.one(ctx, `DELETE FROM machine_invites WHERE code_hash = ? AND expires_at >= ? RETURNING account_id`, hashSecret(code), now())
}

const machineCols = `SELECT id, account_id, name, public_key, created_at, last_seen, coalesce(proof, '')
	FROM machines LEFT JOIN machine_proofs ON machine_id = id `

func (s *store) machines(ctx context.Context, where string, args ...any) ([]Machine, error) {
	rows, err := s.db.QueryContext(ctx, machineCols+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Machine{}
	for rows.Next() {
		var m Machine
		if err := rows.Scan(&m.ID, &m.account, &m.Name, &m.PublicKey, &m.CreatedAt, &m.LastSeen, &m.Proof); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *store) machineByToken(ctx context.Context, token string) (Machine, error) {
	ms, err := s.machines(ctx, `WHERE token_hash = ?`, hashSecret(token))
	if err != nil {
		return Machine{}, err
	}
	if len(ms) == 0 {
		return Machine{}, errNotFound
	}
	return ms[0], nil
}

const deviceCols = `SELECT id, account_id, name, public_key, sign_key, created_at, last_seen FROM devices `

func (s *store) devices(ctx context.Context, where string, args ...any) ([]Device, error) {
	rows, err := s.db.QueryContext(ctx, deviceCols+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Device{}
	for rows.Next() {
		var d Device
		if err := rows.Scan(&d.ID, &d.account, &d.Name, &d.PublicKey, &d.SignKey, &d.CreatedAt, &d.LastSeen); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *store) deviceByToken(ctx context.Context, token string) (Device, error) {
	ds, err := s.devices(ctx, `WHERE token_hash = ?`, hashSecret(token))
	if err != nil {
		return Device{}, err
	}
	if len(ds) == 0 {
		return Device{}, errNotFound
	}
	return ds[0], nil
}

func (s *store) touch(ctx context.Context, table, id string) {
	s.db.ExecContext(ctx, `UPDATE `+table+` SET last_seen = ? WHERE id = ?`, now(), id)
}

func (s *store) remove(ctx context.Context, table, account, id string) error {
	r, err := s.db.ExecContext(ctx, `DELETE FROM `+table+` WHERE id = ? AND account_id = ?`, id, account)
	if err != nil {
		return err
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return errNotFound
	}
	return nil
}

func (s *store) addInvite(ctx context.Context, account string, ttl time.Duration) (string, int64, error) {
	s.db.ExecContext(ctx, `DELETE FROM invites WHERE expires_at < ?`, now())
	code, exp := newSecret("mvi_"), time.Now().Add(ttl).Unix()
	_, err := s.db.ExecContext(ctx, `INSERT INTO invites VALUES (?, ?, ?)`, hashSecret(code), account, exp)
	return code, exp, err
}

func (s *store) dropInvites(ctx context.Context, account string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM invites WHERE account_id = ?1; DELETE FROM machine_invites WHERE account_id = ?1`, account)
	return err
}

// redeemInvite admits a device to the relay, once per invite. It only lets the
// device reach machines; each machine still decides whether to accept its key.
//
// A key the relay already knows needs a proof: a signature by the device's
// signing key. Otherwise anyone with an invite could take another device's place.
func (s *store) redeemInvite(ctx context.Context, code string, d Device, proof string) (Device, string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return d, "", err
	}
	defer tx.Rollback()
	err = tx.QueryRowContext(ctx, `DELETE FROM invites WHERE code_hash = ? AND expires_at >= ? RETURNING account_id`, hashSecret(code), now()).Scan(&d.account)
	if errors.Is(err, sql.ErrNoRows) {
		return d, "", errNotFound
	}
	if err != nil {
		return d, "", err
	}
	known := map[string]bool{}
	var signKey string
	err = tx.QueryRowContext(ctx, `SELECT sign_key FROM devices WHERE account_id = ? AND public_key = ?`, d.account, d.PublicKey).Scan(&signKey)
	if err == nil {
		known[signKey] = true
	} else if !errors.Is(err, sql.ErrNoRows) {
		return d, "", err
	}
	es, err := rosterEntries(ctx, tx, d.account, 0)
	if err != nil {
		return d, "", err
	}
	if list, err := readRoster(es); err == nil {
		if k, ok := list.devices[d.PublicKey]; ok {
			known[k] = true
		}
	}
	sig, _ := canonical(proof)
	for k := range known {
		if k != d.SignKey || !verifySignature(k, []byte(joinDomain+code+"\n"+d.PublicKey), sig) {
			return d, "", errProof
		}
	}
	token := newSecret("mvd_")
	d.ID, d.CreatedAt, d.LastSeen = newID(), now(), now()
	err = tx.QueryRowContext(ctx, `INSERT INTO devices VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (account_id, public_key) DO UPDATE SET name = excluded.name, token_hash = excluded.token_hash
		RETURNING id, created_at`, d.ID, d.account, d.Name, d.PublicKey, d.SignKey, hashSecret(token), d.CreatedAt, d.LastSeen).Scan(&d.ID, &d.CreatedAt)
	if err != nil {
		return d, "", err
	}
	return d, token, tx.Commit()
}

func (s *store) roster(ctx context.Context, account string, from int) ([]json.RawMessage, error) {
	return rosterEntries(ctx, s.db, account, from)
}

// approved reports whether the device is on the signed list.
func (s *store) approved(ctx context.Context, d Device) (bool, error) {
	es, err := s.roster(ctx, d.account, 0)
	if err != nil {
		return false, err
	}
	list, err := readRoster(es)
	if err != nil {
		return false, err
	}
	return list.lists(d.PublicKey, d.SignKey), nil
}

type querier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func rosterEntries(ctx context.Context, q querier, account string, from int) ([]json.RawMessage, error) {
	rows, err := q.QueryContext(ctx, `SELECT entry FROM roster WHERE account_id = ? AND seq >= ? ORDER BY seq`, account, from)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []json.RawMessage{}
	for rows.Next() {
		var e string
		if err := rows.Scan(&e); err != nil {
			return nil, err
		}
		out = append(out, json.RawMessage(e))
	}
	return out, rows.Err()
}

// appendRoster adds entries at exactly the current end of the list, so two
// devices that sign at once can't both win. Every entry has to continue the list
// with a valid signature.
func (s *store) appendRoster(ctx context.Context, account string, at int, entries []json.RawMessage) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	stored, err := rosterEntries(ctx, tx, account, 0)
	if err != nil {
		return err
	}
	if len(stored) != at {
		return errConflict
	}
	list, err := readRoster(stored)
	if err != nil {
		return err
	}
	for i, e := range entries {
		checked, err := list.apply(e)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO roster VALUES (?, ?, ?)`, account, at+i, checked); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// reset forgets every device and the device list, for an owner who lost all
// their devices. Machines keep refusing the new list until they are set up again.
func (s *store) reset(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM devices; DELETE FROM invites; DELETE FROM machine_invites; DELETE FROM roster`)
	return err
}
