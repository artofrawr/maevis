# tmux inside tmux, on purpose

_Design write-up: how maevis's TUI shows a remote session without emulating a
terminal._

maevis's TUI is a sidebar of projects next to a live terminal session on some
host. The obvious way to build that is a terminal emulator inside the TUI:
parse the remote byte stream into a screen buffer, then draw that buffer into
a pane. maevis doesn't do that.

## The trick

The TUI is itself tmux. `maevis` starts a small, maevis-owned tmux server with
two panes: the sidebar (a Bubble Tea program) and a main pane running
`maevis attach`. `maevis attach` is a thin client: it does the end-to-end
handshake, puts the terminal into raw mode, and copies bytes. On the remote
host the daemon runs `tmux attach` in a PTY and streams its output back.

So the bytes your terminal draws are the remote tmux client's bytes, passed
through one more tmux. Your terminal does the rendering, as it always does.

## Why

- **Zero extra latency and full fidelity.** No double rendering, no subset of
  escape sequences someone forgot to implement. Images, mouse, the kitty
  keyboard protocol and OSC 52 all work because nothing in between needs to
  understand them.
- **One less subsystem to own.** A terminal emulator is a project of its
  own. If maevis ever needs its own canvas (a native app, say),
  libghostty-vt is the path, not a homegrown parser.
- **Muscle memory.** Inside a session your tmux is your tmux: your prefix,
  your config, splits, copy mode.

## The hygiene it takes

Nesting tmux has well-known sharp edges. maevis handles them in the outer
layer's generated config:

- **One prefix that collides with nothing.** The outer tmux unbinds every
  default key and binds exactly one prefix (`Alt-m` by default), so `C-b`,
  `C-a` and `C-space` reach the inner session untouched. Inside an existing
  tmux, maevis adds a leader table under your own prefix instead and changes
  nothing in your config.
- **No status bar, no chrome.** The outer layer is invisible apart from a
  pane border.
- **Clipboard through two layers.** An application's OSC 52 has to become a
  buffer in the inner tmux, be forwarded to _its_ terminal (the outer tmux
  pane), and be forwarded again to yours. That takes `set-clipboard on` on both
  servers and declaring the clipboard feature for `tmux*` terminals on the
  inner one, which by default only trusts `xterm*`. The test for this is
  literal: print an OSC 52 in a remote session and check that a buffer appears
  three layers out.
- **Passthrough** (`allow-passthrough on`) so image protocols and other DCS
  sequences make it out.
- **Mouse handoff.** The outer layer selects panes on click and forwards
  everything else when the inner application asked for the mouse.
- **`escape-time 0`**, or every Esc in vim waits half a second per layer.
- **Sizing.** Attaching detaches other viewers by default (`attach -d`), so
  the session is sized for the screen you are looking at. Co-viewing is
  opt-in, and the phone's answer mode attaches with `ignore-size` so it never
  shrinks your desktop session.

## The cost

You need tmux on the client computer, and you can't put custom chrome inside
the attached pane. Both are cheap compared with owning a terminal emulator.
