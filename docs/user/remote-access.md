# Remote access

Your phone, browser and desktop app can drive any computer that runs maevis, wherever both are. They meet at a relay: computers and devices connect out to it, so nothing needs an open port, and it can't read what it passes on.

On the computer maevis runs on, you need no relay. Open the desktop app, or run `maevis` and use the browser.

## Set it up

1. **Get a relay.** [Host your own](../relay.md): one small program on a server with a domain name. It gives you an owner token.
2. **Add your first computer.** Run `maevis up`, or open **Settings → Environments** in the desktop app. Enter the relay's address and the owner token.
3. **Add your phone or browser.** Choose **Add a device**, or use the link `maevis up` shows: open it, or scan its QR code with the phone app.

Your first device is approved from the start. If you set up the relay in the app, that is the app itself, and you approve your phone right where you added it.

## Add another device

1. Choose **Add a device** in **Settings → Environments**, or run `maevis pair` on a computer that is on the relay.
2. Open the link on the new device, or scan the QR code. It works once and for 15 minutes.
3. On a device you already use, open **Settings → Environments**, compare the code with the one on the new device, and approve it.

Until you approve it, the new device can use only the computer whose link it opened. After that it can use all of them.

## Add another computer

1. On an approved device, choose **Add a computer** in **Settings → Environments**. It shows one command.
2. On the new computer, [install maevis](./install.md) and run the command: `maevis up '<join link>'`. In the desktop app, paste the link instead.
3. Your device says when the computer has arrived. All your approved devices then see it.

The link works once and for 15 minutes. You don't need the owner token.

## Several computers

Threads from every computer appear in one list. Each names its computer, and the composer lets you choose where a new thread runs.

To remove a computer or a lost device, use **Settings → Environments** on an approved device. See [Remove a device](../relay.md#remove-a-device).

## Link computers

Link two computers on your relay so that agents on one can start, message and manage threads on the other.

1. Open **Settings → Environments** and choose **Link** on the computer whose agents should reach out. From a shell, run `maevis auth pairing create` on the other computer. Then run `maevis environment link <computer name> --pairing-code <code> --access <mode>` here.
2. A link works in one direction. Tick **Also link … back** for both.

- **What agents may do there**: no more than the link's access level or their own thread's permission mode allows.
- **Expiry**: a link ends after 30 days without use. End it sooner with **Forget**, or on the other computer in **Settings → Sharing & access**.
- **Removed computers**: when you remove a computer from the relay, its links stop working in both directions.

### Read a linked machine's threads

Open a delegated task or a link to a thread on a linked computer to follow it live in the right panel. You can read but not act there. To act, open the thread on that computer from your own list.
