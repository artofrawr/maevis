# maevis

An open-source, phone-first workspace for coding agents: threads, worktrees, diffs, PRs and a terminal. Clients reach every machine through an end-to-end-encrypted relay that anyone can host.

[AGENTS.md](AGENTS.md) has the working rules for the code: read it first.

- **Seeded once, not a fork.** The code started from the MIT project credited in [NOTICE](NOTICE) and is its own product: don't track or merge upstream, and don't reintroduce its branding or names. Keep its MIT notice, `LICENSE-T3CODE`. Names that belong to its own repositories, such as the files in its `audio.cpp` releases, keep their real spelling.
- **Apache-2.0**, with a DCO sign-off on contributions. "maevis" is protected by [TRADEMARK.md](TRADEMARK.md).
- **Fully open source, and self-hosted.** Everyone runs their own relay. There is no hosted service, account or paid version, so don't add code, copy or defaults that assume one.
- **Built for its maintainer's own daily work**, and as a case study. That decides priorities.

## Repo map

- `apps/server` — the machine side: runs Claude Code and Codex, `maevis` CLI. `src/machineRelay` joins a relay and notifies devices
- `apps/web`, `apps/desktop`, `apps/mobile` — the clients (React, Electron, Expo). The relay serves the web build
- `packages/relay-link` — the encrypted link: Noise, pairing, device list, streams, notifications. Shared by machine and clients
- `packages/contracts/src/productScope.ts` — what maevis offers. OpenCode and ACP agents are in the tree but hidden here
- `relay/`, `cmd/maevis-relay` — the self-hosted relay (Go, SQLite), built with the web client by the root `Dockerfile`; `deploy/relay.compose.yml` runs it
- `scripts/install.sh`, `.github/workflows/release.yml` — the installer at maevis.ai/install.sh, and [releases](docs/operations/release.md): `scripts/release-local.sh`
- `docs/` — [relay](docs/relay.md), [security](docs/SECURITY.md), [protocol](docs/PROTOCOL.md)
