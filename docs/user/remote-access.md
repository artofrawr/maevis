# Remote access

Your phone, browser and desktop app can drive any machine that runs maevis, wherever both are.

## Through a relay

A relay is the usual way: it needs no open ports, works across networks, and is end-to-end encrypted. [Host your own relay](../relay.md) covers setting one up.

1. On the machine, open **Settings → Environments** in the desktop app, or run `maevis relay setup <address>`.
2. Make a link with **Add a device**, or `maevis relay link`.
3. Open the link on the other device, or scan its QR code in the phone app.

A second device can reach only the machine it paired with until you approve it in **Settings → Environments** on a device you already use. Compare the code on both screens first.

## On the same network

Without a relay, a device can connect directly over your local network or a VPN such as Tailscale. Turn on **Network access** in **Settings → Sharing & access**, or start the server with `maevis --host 0.0.0.0`, then open the pairing link it shows. `maevis pair` makes another.

This traffic is not encrypted by maevis, so use it only on networks you trust.

## Over SSH

The desktop app can start and reach maevis on any host you can open with `ssh`: **Settings → Environments → Add environment → SSH**.

## Several machines

Threads from every connected machine appear in one list. Each names its machine, and the composer lets you choose where a new thread runs.

## Link another environment

Link two machines so that agents on one can start, message and manage threads on the other.

1. On the machine whose agents should reach out, open **Settings → Environments** and choose **Link**, or drag from one machine's `+` to another on the map. **Link several…** does many at once. From a shell, run `maevis pair` on the other machine, then `maevis environment link <address> --pairing-code <code> --access <mode>` here.
2. A link works in one direction. Tick **Also link … back** for both.

- **What agents may do there**: no more than the link's access level or their own thread's permission mode allows.
- **Expiry**: a link ends after 30 days without use. End it sooner with **Forget**, or on the other machine in **Settings → Sharing & access**.
- **Addresses**: a link prefers an encrypted address. It uses plain `http://` only for a private address on your own network (`10.x`, `172.16–31.x`, `192.168.x`), and only if you gave it nothing better.

### Read a linked machine's threads

Open a delegated task or a link to a thread on a linked machine to follow it live in the right panel, without pairing your own device with that machine. You can read but not act. **Connect to interact** pairs your device, and then you can.
