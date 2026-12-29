# maevis

**Your coding agents, on all your machines, from your phone.**

maevis runs Claude Code and Codex on the computers you already have and gives you one place to drive them: a thread per task, each with its own worktree, diff and pull request, and a terminal beside it. Start work at your desk, approve a command from the train.

- **Bring your own subscription.** maevis drives the Claude Code and Codex you are signed in to.
- **Every machine at once.** A Mac and three Linux boxes show up as one list. Nothing needs an open port: machines dial out to a relay.
- **End-to-end encrypted.** The relay forwards ciphertext. It can't read your code, and it can't add itself or anyone else to your devices.
- **Host it yourself.** The relay is one small program with a SQLite file. No account, no telemetry.
- **Asks first.** Agents start supervised: they ask before they change files or run commands.

> [!NOTE]
> maevis is pre-release.

## Try it on one machine

You need `claude` or `codex` installed and signed in. On a Mac with Apple silicon, [download the app](https://maevis.ai/download). On Linux, or for the command line on a Mac:

```sh
curl -fsSL https://maevis.ai/install.sh | sh
maevis
```

To build it yourself, see [Install maevis](docs/user/install.md#build-from-source).

## Reach it from anywhere

Run the relay on a server with a domain name:

```sh
docker build -t maevis-relay .
docker run -d --name maevis-relay -p 7070:7070 -v maevis-relay:/data maevis-relay
docker logs maevis-relay     # prints your owner token once
```

Put HTTPS in front of it, then on each machine:

```sh
maevis service install       # keeps maevis running in the background
maevis relay setup relay.example.com
maevis relay link            # prints a link and a QR code
```

Open the link on your phone or in a browser. [docs/relay.md](docs/relay.md) has the details: reverse proxies, approving more devices, backups, and what to do when you lose a device.

## Documentation

- [Host your own relay](docs/relay.md)
- [How the encryption works, and what the relay can see](docs/SECURITY.md)
- [The relay protocol](docs/PROTOCOL.md)
- [User guide](docs/user/README.md)
- [Contributing](CONTRIBUTING.md)

## Licence

Apache-2.0: see [LICENSE](LICENSE). Parts come from an MIT-licensed project, credited in [NOTICE](NOTICE). The name "maevis" and its logo are covered by a [trademark policy](TRADEMARK.md).
