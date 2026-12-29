# Install maevis

maevis runs on the computers your agents work on: Macs with Apple silicon, and Linux with glibc 2.35 or newer (Ubuntu 22.04, Debian 12) on x64 or arm64. Install at least one agent there too (see [Providers](#providers)).

There is no Windows release yet. On Windows, open maevis in a browser and run your agents on another computer. What these guides say about running maevis on Windows applies to a version you build yourself.

## Mac app

[Download the app](https://maevis.ai/download) and drag it to Applications. It contains the server, and updates itself.

## Command line

```bash
curl -fsSL https://maevis.ai/install.sh | sh
```

This puts `maevis` in `~/.local/bin` and needs no Node.js. `maevis update` installs newer versions, and `maevis uninstall` removes it and keeps your projects and threads.

| Task                                     | Command                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| Start the server and open the web client | `maevis` (or `maevis ./my-project`)                                      |
| Keep the server running                  | `maevis service install` ([Background service](./background-service.md)) |
| Put this machine on a relay              | `maevis relay setup <address>` ([Host your own relay](../relay.md))      |
| Add a phone or browser through the relay | `maevis relay link`                                                      |

## Build from source

You need [Node.js 26.15.1](https://nodejs.org), [pnpm 12](https://pnpm.io) and Git.

```bash
git clone https://github.com/artofrawr/maevis
cd maevis
pnpm install
(cd apps/web && pnpm exec vp build)
(cd apps/server && pnpm exec vp pack)
ln -s "$PWD/apps/server/dist/bin.mjs" ~/.local/bin/maevis
```

For the desktop app, run `pnpm exec vp run build:desktop`, then `pnpm exec vp run start:desktop`.

## Mobile app

The iPhone app builds with Xcode: see [Mobile development](../internals/13_mobile-development.md). Until it is in the App Store, you can also open your relay's address in the phone's browser and add it to the Home Screen.

## Providers

Agents run on the machine, so install and sign in there.

| Provider        | Set up                                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Claude Code** | Install [Claude Code](https://code.claude.com/docs) and run `claude auth login`. See [Claude](./providers-claude.md). |
| **Codex**       | Install [Codex](https://developers.openai.com/codex/cli) and run `codex login`. See [Codex](./providers-codex.md).    |

If a provider is missing in **Settings → Providers**, maevis can't find its command. Set **Command** there to the full path.

### Provider check timeouts

If a provider works in your terminal but its status check times out in maevis, give the check longer. Set the time in milliseconds in the server's environment, or in the background service's [`service.env`](./background-service.md), then restart maevis:

```bash
MAEVIS_CODEX_PROBE_TIMEOUT_MS=60000 MAEVIS_CLAUDE_PROBE_TIMEOUT_MS=60000 maevis
```
