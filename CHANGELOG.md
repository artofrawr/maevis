# Changelog

What changed for people who use maevis, newest release first. [maevis.ai/changelog](https://maevis.ai/changelog/) shows this file.

## 0.3.0 - 2026-12-30

Your computers and devices now meet in one place: on the same computer, or through your relay.

### Breaking

- **Connections over the local network, Tailscale, SSH and typed addresses are gone.** To reach a computer from another device, [host a relay](https://maevis.ai/docs/relay/) and run `maevis up`. On the same computer you still need no relay.
- **Update your relay too.** Build the new image and replace the container. Your computers and devices reconnect by themselves.

### Added

- `maevis up` sets up a computer in one step: it keeps maevis running in the background, joins your relay and shows a QR code for your first device.
- **Add a computer** in **Settings → Environments** makes a join link. Run `maevis up '<join link>'` on the new computer, without the owner token.
- Remove a computer from your relay on any approved device, even when that computer is offline or gone.

### Changed

- **Settings → Environments** is now the one page to add, approve and remove computers and devices.
- `maevis pair` makes its link through the relay.
- Links between computers, which let agents on one work with threads on the other, run through the relay.

### Removed

- The request to star maevis on GitHub.
- Jujutsu, which source control settings listed as "Coming Soon".

### Fixed

- The iPhone app builds for a physical iPhone again. Its share extension was missing your Apple team.

## 0.2.5 - 2026-12-29

The first public release.

### Added

- Run Claude Code and Codex side by side, with a thread for each task and a Git worktree to keep its changes apart.
- Review diffs, use a terminal and open GitHub pull requests next to the thread.
- Reach your computers from a phone, a browser or the Mac app through an end-to-end-encrypted relay that you host.
- A Mac app for Apple silicon, and a command line for Macs and Linux.
