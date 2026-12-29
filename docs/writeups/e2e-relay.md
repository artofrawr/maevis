# A relay that cannot read your terminals

_Design write-up: maevis's end-to-end encrypted relay protocol._

maevis lets you attach to a tmux session on any of your hosts from a
laptop or a phone, with no SSH and no inbound ports. Every daemon dials out to
a relay; clients dial the same relay; the relay pairs them. That makes the
relay the most interesting box in the system, and the one I wanted to be able
to hand to someone else to run without asking them to trust it with what
scrolls past in my terminals.

## The constraint

Two things pull in opposite directions:

1. The relay has to know _a lot_ to be useful. It draws the sidebar (which
   hosts, which projects, which sessions), it knows when an agent got
   blocked so it can buzz your phone, and it decides which daemon a client's
   attach should go to.
2. The relay must know _nothing_ about terminal content: not output, not
   keystrokes, not even the size of your window.

So the design starts with an explicit metadata boundary rather than "encrypt
everything": registry and agent state are plaintext to the relay by design;
the byte stream never is. That boundary is written down in the protocol spec
and in `SECURITY.md`, because "E2E" without a boundary is marketing.

## Two kinds of frames

Every connection carries two kinds of websocket messages:

- **Text frames** are JSON control messages: snapshots of the registry,
  attach requests, agent-state events, notifications.
- **Binary frames** are `kind · stream-id · payload`. The relay reads the
  first five bytes to route the frame to the other end of the stream, and
  never looks at the payload.

That split keeps the relay small: routing an attach is a map lookup and a
queue push.

## The handshake

Each host gets an X25519 keypair when it enrolls; each client device gets
one when it signs in. An attach runs **Noise IK** with the client as
initiator:

- _I_ (initiator) sends its static key in the first message, encrypted.
- _K_ (responder) means the client already knows the host's static key.

The client learns that key from the relay, which is exactly what we must not
trust blindly, so it pins it the first time (trust on first use) after
showing the fingerprint. `maevis enroll` prints the same fingerprint on the
host; a key that later changes is a hard stop, not a prompt.

The daemon, on its side, only completes the handshake if the initiator's
static key equals the device key the relay announced for this attach. The
stream id is in the Noise prologue, so a handshake recorded for one stream
cannot be replayed onto another.

After the handshake, everything that describes the terminal travels
encrypted: data in both directions, resize, select-window, and the exit
reason. Even "the user resized to 120×40" is content.

## Two implementations, one set of vectors

The daemon and TUI are Go; the browser is TypeScript. Crypto implemented twice
is crypto implemented differently, so the repository has one file of test
vectors: fixed static and ephemeral keys, both handshake messages, and a
transcript of transport messages in both directions. The Go test generates
it; the TypeScript test (a hand-written Noise on top of `@noble`) must produce
the same bytes. CI runs both.

## What the relay can still do

Honesty section:

- It sees metadata: host and project names, directories, git remotes, when
  agents get blocked. That is the price of a sidebar and notifications.
- It can deny service.
- It vouches for which device keys belong to your account. A hostile operator
  could add a device of its own. The planned fix is device lists signed by an
  existing device so daemons verify rather than trust, and the key design
  already allows it.
- It serves the web client's JavaScript, which holds the browser's key. This
  is the standard web-E2E caveat; the TUI and the native apps are not
  affected.

Within those limits the relay is safe to run for others by construction: it
has no key that opens a terminal.
