package relay

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"unicode/utf16"
	"unicode/utf8"
)

// The device list, as packages/relay-link/src/roster.ts defines it. Machines
// and devices check it themselves and don't trust the relay. The relay checks it
// too, so that a device that isn't on the list can't fill it with entries
// everyone else refuses. It must never accept an entry the others would not.

const (
	rosterDomain     = "maevis device list v1\n"
	maxRosterEntries = 10_000
	maxEntryBody     = 4 << 10
)

var errRoster = errors.New("invalid device list")

func badEntry(why string) error { return fmt.Errorf("%w: %s", errRoster, why) }

type rosterState struct {
	length   int
	hash     string
	devices  map[string]string // public key to signing key
	machines map[string]bool
}

type rosterEntry struct {
	Body string `json:"body"`
	Sig  string `json:"sig"`
}

// object decodes by exact field name. encoding/json would also match "KEY" to
// a field named key, which the clients don't.
func object(b []byte) map[string]json.RawMessage {
	var m map[string]json.RawMessage
	if !utf8.Valid(b) || json.Unmarshal(b, &m) != nil {
		return nil
	}
	return m
}

func str(m map[string]json.RawMessage, name string) string {
	var s *string
	if json.Unmarshal(m[name], &s) != nil || s == nil {
		return ""
	}
	return *s
}

func num(m map[string]json.RawMessage, name string) float64 {
	var n *float64
	if json.Unmarshal(m[name], &n) != nil || n == nil {
		return -1
	}
	return *n
}

// canonical decodes base64 that has only this spelling.
func canonical(s string) ([]byte, bool) {
	b, err := base64.StdEncoding.DecodeString(s)
	return b, err == nil && base64.StdEncoding.EncodeToString(b) == s
}

func isKey(s string) bool {
	b, ok := canonical(s)
	return ok && len(b) == 32
}

func isText(s string, max int) bool { return s != "" && len(utf16.Encode([]rune(s))) <= max }

func verifySignature(signKey string, msg, sig []byte) bool {
	k, ok := canonical(signKey)
	return ok && len(k) == ed25519.PublicKeySize && ed25519.Verify(k, msg, sig)
}

// apply checks one entry and adds it. It returns what to store.
func (r *rosterState) apply(raw []byte) (string, error) {
	outer := object(raw)
	entry := rosterEntry{Body: str(outer, "body"), Sig: str(outer, "sig")}
	bytes, ok := canonical(entry.Body)
	sig, sigOK := canonical(entry.Sig)
	if !ok || !sigOK || len(bytes) == 0 || len(bytes) > maxEntryBody {
		return "", badEntry("malformed entry")
	}
	body := object(bytes)
	action := object(body["action"])
	by := str(body, "by")
	if body == nil || action == nil || num(body, "v") != 1 || !isKey(by) {
		return "", badEntry("unknown entry")
	}
	if r.length >= maxRosterEntries {
		return "", badEntry("too long")
	}
	var prev *string
	if json.Unmarshal(body["prev"], &prev) != nil || prev == nil || *prev != r.hash || num(body, "seq") != float64(r.length) {
		return "", badEntry("broken chain")
	}

	kind, key, signKey, id := str(action, "type"), str(action, "key"), str(action, "signKey"), str(action, "id")
	signer := r.length == 0 && kind == "add-device" && signKey == by
	for _, known := range r.devices {
		signer = signer || (r.length > 0 && known == by)
	}
	if !signer {
		return "", badEntry("signed by a device that is not on the list")
	}
	if !verifySignature(by, append([]byte(rosterDomain), bytes...), sig) {
		return "", badEntry("bad signature")
	}

	switch kind {
	case "add-device":
		if !isKey(key) || !isKey(signKey) || !isText(str(action, "name"), 200) {
			return "", badEntry("unknown entry")
		}
		for k, s := range r.devices {
			if k == key || s == signKey {
				return "", badEntry("device already on the list")
			}
		}
		r.devices[key] = signKey
	case "remove-device":
		if _, ok := r.devices[key]; !ok {
			return "", badEntry("no such device")
		}
		if len(r.devices) == 1 {
			return "", badEntry("the last device can't be removed")
		}
		delete(r.devices, key)
	case "add-machine":
		if !isText(id, 64) || !isKey(key) || !isText(str(action, "name"), 200) {
			return "", badEntry("unknown entry")
		}
		if v, ok := action["unpair"]; ok && !isKey(str(action, "unpair")) {
			return "", badEntry("unknown entry " + string(v[:min(len(v), 20)]))
		}
		r.machines[id] = true
	case "remove-machine":
		if !r.machines[id] {
			return "", badEntry("no such machine")
		}
		delete(r.machines, id)
	default:
		return "", badEntry("unknown entry")
	}
	h := sha256.Sum256(bytes)
	r.hash = base64.StdEncoding.EncodeToString(h[:])
	r.length++
	stored, err := json.Marshal(entry)
	return string(stored), err
}

func readRoster(entries []json.RawMessage) (*rosterState, error) {
	r := &rosterState{devices: map[string]string{}, machines: map[string]bool{}}
	for _, e := range entries {
		if _, err := r.apply(e); err != nil {
			return nil, err
		}
	}
	return r, nil
}

// lists reports whether the device is on the list with this signing key.
func (r *rosterState) lists(publicKey, signKey string) bool {
	s, ok := r.devices[publicKey]
	return ok && s == signKey
}
