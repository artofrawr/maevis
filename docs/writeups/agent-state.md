# Is the agent working, blocked, or done?

_Design write-up: agent-state detection in maevis._

The sidebar is only worth having if its dots are right. A dot that says
"working" while Claude Code has been waiting ten minutes for a permission
decision costs ten minutes. maevis's rule is short: **state comes from the
agent, not from the screen.**

## Four states and an unread marker

Per pane, an agent is `working` (running a turn), `blocked` (waiting on a
permission decision or a question), `done` (finished its turn, waiting for the
next prompt) or `idle` (no agent, or nothing happening). A binding rolls its
panes up: anything blocked wins, then working, then done.

The second half of the model came from using it: _state_ tells you what is
happening now; it does not tell you that something happened while you looked
elsewhere. So bindings carry an **unread** marker, set when the roll-up
enters `done` or `blocked` while no client is looking at the binding, and
cleared when one does. It is the chat-app model, and it is what makes "I'll
check back later" work.

## Adapters

Detection is an interface, so supporting another agent is one package:

```go
type Adapter interface {
	Detect(p Pane) bool
	Subscribe(p Pane, stop <-chan struct{}) <-chan Update
	Install(session string, env map[string]string) error
}
```

A tracker runs over every pane of every maevis session. For each pane it asks
the adapters in order and subscribes to the first that claims it.

### Hooks first

Claude Code fires hooks on the events that matter: `UserPromptSubmit`,
`PreToolUse`, `PermissionRequest`, `PostToolUse`, `Notification`, `Stop`,
`SessionEnd`. maevis installs one command, `maevis hook`, for all of them.
Claude Code runs every matching hook, so maevis's entry sits next to the
user's own instead of replacing them.

The command is inert outside maevis: it needs `MAEVIS_SOCKET` (set in the
environment of every maevis session) and `TMUX_PANE` (set by tmux). Inside a
session it sends the event name, notification type and tool name to the
daemon's unix socket and waits for an ack, so that two hooks fired a
millisecond apart are applied in order. The hook payload, which can contain
your prompt, never leaves the host.

The mapping is a table: prompt submitted or tool finished → working;
permission request, `AskUserQuestion`, or a permission notification → blocked;
`Stop` → done; `SessionEnd` → idle.

### Processes as a fallback

For agents without hooks, a process adapter looks at the pane's foreground
command (`codex`, `aider`, `gemini`, …) for presence and at the CPU time of
the pane's process tree for working versus idle. It cannot see blocked or
done, and it says so by never reporting them.

Hand-over between the two matters. A pane running Claude Code starts out
claimed by the process adapter (the hooks have not fired yet). The first hook
event re-runs detection and the hook adapter takes over. When the pane's
foreground command turns back into a shell after having been something else,
the agent is gone and the pane is released.

### Screens never

Parsing the terminal for "Do you want to proceed?" works in a demo and fails
on the next release of the agent, a different locale, or a long tool output
that happens to contain the phrase. False positives in a notification system
train people to ignore it. It is not in the design.

## Notifications from state

The relay turns roll-up transitions into notifications with a few rules that
came straight from the unread model: blocked fires at once; done waits
(default 30 s) so a quick follow-up prompt doesn't buzz you; nothing fires for
a binding a client is looking at; projects can be muted; quiet hours apply.
Notifications carry metadata only and deep-link to the right window, so the
phone opens on the question being asked.
