package relay

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Frames on a machine's connection: op, channel id (big endian), payload.
// On a device's connection there is one channel, so frames are bare payloads.
const (
	opOpen   = 1 // relay → machine: a device connected; payload is JSON
	opData   = 2 // both ways: ciphertext
	opClose  = 3 // both ways: payload is a reason
	opRoster = 4 // relay → machine: the device list changed
	opPing   = 5 // machine → relay, which echoes it
)

const (
	maxFrame     = 128 << 10
	queueBytes   = 32 << 20
	writeTimeout = 20 * time.Second
	pingEvery    = 25 * time.Second
	// Channels one device may hold to one machine: an app keeps one and briefly
	// two while it moves between networks.
	maxChannelsPerDevice = 16
)

// Close codes a client can act on.
const (
	closeOffline   = websocket.StatusCode(4404)
	closeRevoked   = websocket.StatusCode(4401)
	closeCongested = websocket.StatusCode(4408)
	closeTooMany   = websocket.StatusCode(4429)
)

// conn writes to a websocket from one goroutine through a queue bounded in
// bytes, so a slow reader can't hold up the peers that share its machine.
type conn struct {
	ws     *websocket.Conn
	mu     sync.Mutex
	queue  [][]byte
	size   int
	last   func() // set by finish: runs once the queue is empty
	wake   chan struct{}
	ctx    context.Context
	cancel context.CancelFunc
}

func newConn(parent context.Context, ws *websocket.Conn) *conn {
	ctx, cancel := context.WithCancel(parent)
	c := &conn{ws: ws, wake: make(chan struct{}, 1), ctx: ctx, cancel: cancel}
	ws.SetReadLimit(maxFrame)
	go c.writeLoop()
	go c.pingLoop()
	return c
}

func (c *conn) send(b []byte) bool {
	c.mu.Lock()
	if c.last != nil {
		c.mu.Unlock()
		return true
	}
	if c.size+len(b) > queueBytes {
		c.mu.Unlock()
		return false
	}
	c.queue = append(c.queue, b)
	c.size += len(b)
	c.mu.Unlock()
	select {
	case c.wake <- struct{}{}:
	default:
	}
	return true
}

func (c *conn) writeLoop() {
	defer c.cancel()
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-c.wake:
		}
		for {
			c.mu.Lock()
			batch, last := c.queue, c.last
			c.queue = nil
			c.mu.Unlock()
			if len(batch) == 0 {
				if last != nil {
					last()
					return
				}
				break
			}
			for _, b := range batch {
				ctx, cancel := context.WithTimeout(c.ctx, writeTimeout)
				err := c.ws.Write(ctx, websocket.MessageBinary, b)
				cancel()
				if err != nil {
					return
				}
				c.mu.Lock()
				c.size -= len(b)
				c.mu.Unlock()
			}
		}
	}
}

func (c *conn) pingLoop() {
	t := time.NewTicker(pingEvery)
	defer t.Stop()
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-t.C:
			ctx, cancel := context.WithTimeout(c.ctx, writeTimeout)
			err := c.ws.Ping(ctx)
			cancel()
			if err != nil {
				c.cancel()
				return
			}
		}
	}
}

// finish closes after everything queued is sent, so the last message, which may
// say why, arrives.
func (c *conn) finish(code websocket.StatusCode, reason string) {
	c.mu.Lock()
	if c.last == nil {
		c.last = func() { c.ws.Close(code, reason) }
	}
	c.mu.Unlock()
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

// close drops whatever is still queued.
func (c *conn) close(code websocket.StatusCode, reason string) {
	go func() {
		c.ws.Close(code, reason)
		c.cancel()
	}()
}

type hub struct {
	mu       sync.Mutex
	machines map[string]*machineConn
}

type machineConn struct {
	*conn
	m        Machine
	next     uint32
	channels map[uint32]*channel // guarded by hub.mu
}

type channel struct {
	*conn
	id     uint32
	device Device
}

func newHub() *hub { return &hub{machines: map[string]*machineConn{}} }

func (h *hub) online(id string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.machines[id] != nil
}

func frame(op byte, id uint32, payload []byte) []byte {
	b := make([]byte, 5+len(payload))
	b[0] = op
	binary.BigEndian.PutUint32(b[1:], id)
	copy(b[5:], payload)
	return b
}

// serveMachine runs a machine's connection until it ends. A newer connection
// from the same machine replaces an older one, which may be half dead.
func (h *hub) serveMachine(ctx context.Context, m Machine, ws *websocket.Conn) error {
	mc := &machineConn{conn: newConn(ctx, ws), m: m, channels: map[uint32]*channel{}}
	h.mu.Lock()
	old := h.machines[m.ID]
	h.machines[m.ID] = mc
	h.mu.Unlock()
	if old != nil {
		old.close(websocket.StatusPolicyViolation, "replaced by a newer connection")
	}
	defer func() {
		mc.cancel()
		h.mu.Lock()
		if h.machines[m.ID] == mc {
			delete(h.machines, m.ID)
		}
		var open []*channel
		for _, ch := range mc.channels {
			open = append(open, ch)
		}
		h.mu.Unlock()
		for _, ch := range open {
			ch.finish(closeOffline, "machine disconnected")
		}
	}()
	for {
		typ, b, err := ws.Read(mc.ctx)
		if err != nil {
			return err
		}
		if typ != websocket.MessageBinary || len(b) < 5 {
			return errors.New("bad frame")
		}
		if b[0] == opPing {
			mc.send(frame(opPing, 0, nil))
			continue
		}
		id := binary.BigEndian.Uint32(b[1:])
		h.mu.Lock()
		ch := mc.channels[id]
		h.mu.Unlock()
		if ch == nil {
			continue
		}
		switch b[0] {
		case opData:
			if !ch.send(b[5:]) {
				ch.close(closeCongested, "device fell behind")
			}
		case opClose:
			ch.finish(websocket.StatusNormalClosure, truncate(string(b[5:]), 120))
		}
	}
}

// serveDevice joins one device connection to its machine until either ends.
func (h *hub) serveDevice(ctx context.Context, d Device, machineID string, ws *websocket.Conn) {
	ch := &channel{conn: newConn(ctx, ws), device: d}
	h.mu.Lock()
	mc := h.machines[machineID]
	if mc == nil || mc.m.account != d.account {
		h.mu.Unlock()
		ch.close(closeOffline, "machine is offline")
		<-ch.ctx.Done()
		return
	}
	n := 0
	for _, o := range mc.channels {
		if o.device.ID == d.ID {
			n++
		}
	}
	if n >= maxChannelsPerDevice {
		h.mu.Unlock()
		ch.close(closeTooMany, "too many connections")
		<-ch.ctx.Done()
		return
	}
	mc.next++
	ch.id = mc.next
	mc.channels[ch.id] = ch
	info, _ := json.Marshal(map[string]string{"deviceId": d.ID, "publicKey": d.PublicKey})
	ok := mc.send(frame(opOpen, ch.id, info))
	h.mu.Unlock()

	defer func() {
		ch.cancel()
		h.mu.Lock()
		delete(mc.channels, ch.id)
		h.mu.Unlock()
		mc.send(frame(opClose, ch.id, nil))
	}()
	for ok {
		typ, b, err := ws.Read(ch.ctx)
		if err != nil {
			return
		}
		if typ != websocket.MessageBinary {
			ch.close(websocket.StatusUnsupportedData, "binary frames only")
			return
		}
		ok = mc.send(frame(opData, ch.id, b))
	}
	ch.close(closeCongested, "machine fell behind")
}

func (h *hub) dropMachine(id string) {
	h.mu.Lock()
	mc := h.machines[id]
	h.mu.Unlock()
	if mc != nil {
		mc.close(closeRevoked, "machine removed")
	}
}

func (h *hub) dropDevice(id string) {
	h.mu.Lock()
	var chs []*channel
	for _, mc := range h.machines {
		for _, ch := range mc.channels {
			if ch.device.ID == id {
				chs = append(chs, ch)
			}
		}
	}
	h.mu.Unlock()
	for _, ch := range chs {
		ch.close(closeRevoked, "device removed")
	}
}

func (h *hub) rosterChanged(account string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, mc := range h.machines {
		if mc.m.account == account {
			mc.send(frame(opRoster, 0, nil))
		}
	}
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}
