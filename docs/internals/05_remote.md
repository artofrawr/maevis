# Remote architecture

Each connection joins a client to one environment over HTTP and WebSocket. There are two routes:
loopback on the same computer, and the [relay](../PROTOCOL.md) for everything else. The server
listens only on loopback. The route changes how the client reaches the server, not the execution
model.

## Identity is independent of the route

- An environment keeps its ID across restarts and endpoint changes. Repository identity can
  correlate clones across environments (preferring `upstream` for PR features, grouping forks by
  `origin`), but work never silently crosses environments.
- [Environment ID initialization](../../apps/server/src/environment/ServerEnvironment.ts) publishes
  atomically and retains repair state so concurrent initializers choose the same winner; do not
  sweep that recovery state as temp cleanup.
- **Routes are untrusted hints.** Only the connecting client can prove reachability. Never fall back
  to loopback when the relay is unavailable (loopback names the client's own machine), and verify
  that a loopback route answers as the expected environment before sending credentials: another
  server can hold the port.
- Pull request routing trust covers the saved route set: adding or changing a route revokes trust;
  reordering does not.

## Peer links

A [peer link](../../apps/server/src/peer/PeerLinks.ts) lets one environment's agents work in another
by signing in to the target's `/mcp` as an ordinary OAuth client (`maevis-peer-link`). The receiving
side lists and revokes it in Sharing & access like any other session, and owns its expiry/renewal.

- **Links go over the relay.** [`PeerTransport`](../../apps/server/src/peer/PeerTransport.ts) opens
  a channel to `https://<machine id>.machine.invalid` with this machine's own key. The only other
  address a link may have is loopback, for a second server on this computer. It never follows a
  redirect: the pairing code and the link's token would travel with it.
- **The channel is not a credential.** A device's channel gets a session attached; another machine's
  gets none, and its `Authorization` header is kept and judged. Being on the device list says who may
  knock, and the link's token says what they may do. Keep the two apart: giving machines a session
  would let one compromised machine drive all of them.
- **One stored state, two readers.** `PeerTransport` derives everything from what `MachineRelay`
  stores and saves nothing itself, so the CLI can link without a running server. Whatever changes
  the relay or the device list must call its `reload`.

- **Mode ceilings always narrow.** Forwarded calls carry the calling agent's modes in
  `Maevis-Mode-Limit`, which the receiving `/mcp` can only intersect downward with the link's approved
  access.
- **Non-full-access links are fenced by `linkOrigin`.** Threads launched by a peer link (and their
  derived forks, subagents, and spawned threads) carry an immutable `linkOrigin` stamp enforced in
  shared access rules ([`mcp/linkOrigin.ts`](../../apps/server/src/mcp/linkOrigin.ts)). Below full
  access, linked work can mutate only threads with the same origin, cannot touch projects, settings,
  or further links, and skips project setup scripts and worktree layout commands
  (in a project that declares a layout, a worktree launch or handoff for such a thread fails;
  restoring a missing folder brings back plain checkouts). Full-access links are not fenced because
  their agents already run as the receiving OS user. Being unfenced only answers who asked: a
  layout command still runs only with a person's approval of its text, and for an agent only from
  a thread in Full access, both checked in
  [`TaskFolders`](../../apps/server/src/workspace/TaskFolders.ts) at every run.
- **Namespace idempotency keys.** All callers on the linking side share one session on the receiving
  side, so idempotency keys must be hashed with the caller's namespace before forwarding.
- **Clients read linked threads as standard thread streams.**
  [`PeerThreadRelay`](../../apps/server/src/peer/PeerThreadRelay.ts) proxies the same stream format
  read-only so there is no second transcript schema to maintain.

## The web client can live on another origin

A relay serves the web client, which stores its connection catalog in the browser and reaches each
machine through the encrypted link. The page's origin is then the relay, not an environment, so code
must not assume a backend answers on `window.location.origin`.

## Desktop port forwarding tunnels loopback

The desktop app forwards a local port to a remote environment's loopback through
`/api/preview/tunnel` on the environment's own origin:

- **No direct fallback.** A failed or disabled tunnel must error rather than silently load the
  reviewer's own localhost.
- **Media tickets and local-owner check.** Desktop main holds no environment credentials, so the
  renderer supplies a media ticket per connection (also tracking route switches). Because a
  forwarded port is a plain local port, on Linux and macOS the listener serves only connections the system attributes to the current OS user (`/proc/net/tcp`
  on Linux, `lsof` on macOS), and a connection whose owner cannot be read is refused. On Windows
  the listener does not check the owner.

## Access and process ownership are separate

- The relay supplies a route; auth remains the environment's responsibility.
- Remote servers outlive client releases. Clients negotiate features via advertised capabilities
  rather than assuming version parity. Process replacement uses the
  [update protocol](./07_server-updates.md).
