# How maevis protects your machines

A device that can drive maevis can run commands on your computer. This page says who can become such a device, what the relay can see, and what maevis does not protect against.

## What the relay can and cannot do

Devices and machines encrypt to each other with Noise IK (`Noise_IK_25519_ChaChaPoly_BLAKE2s`), with fresh keys for each connection. The relay holds none of the keys.

| The relay can see                               | The relay cannot                                        |
| ----------------------------------------------- | ------------------------------------------------------- |
| names you give machines and devices             | read or change prompts, code, diffs or terminal output  |
| public keys, addresses, and when each is online | see which page or thread you open                       |
| how much data flows, and when                   | add a device or a machine, or replace one's key         |
|                                                 | undo a removal for a machine or device that has seen it |

It can refuse to deliver traffic, and can take you offline.

Notifications are encrypted by the machine to the browser that shows them (RFC 8291). The relay signs and forwards them to the browser's push service. Both see that a machine notified a browser, and when, but not the text. The browser shows it on your lock screen: thread and project names, never prompts or code.

## How trust starts

1. A machine shows a **pairing link**. It holds the machine's public key and a one-time secret, both after the `#`, which browsers never send. The relay learns neither.
2. The device checks the machine's key against the link. The machine checks that the device knows the secret. Neither takes the relay's word.
3. The first device starts the **device list**: a log in which every entry is signed and names the entry before it. From then on, only a device already on the list can add or remove devices. The relay refuses changes from any other device too, so a guest can't block yours.
4. A later device is limited to the machine it paired with. For access to the others, an approved device adds it after you compare an 80-bit code on both screens.

Machines and devices remember the newest list they saw and refuse a shorter or different one. They also pass the list to each other inside their encrypted connections, so a relay that hides a removal is found out as soon as two of them talk.

## What a machine does with a device's request

The encrypted connection is the credential. The machine drops any credential, cookie, origin or claimed address in a request and attaches its own session for that device. Requests arrive without a network address, so nothing that trusts "this computer" or "the local network" applies to them.

Removing a device ends its sessions and closes its connections, on every machine it was paired with, whether or not you had approved it. It also cancels pairing links that nobody has opened yet. A machine that is offline does this as soon as it hears of the removal.

## What maevis does not protect against

- **The web client trusts whoever serves it.** The relay serves the web page. Someone who controls the relay's server could change that page and use your browser's access. If you don't run the relay yourself, or want more than your server's word, use the phone or desktop app.
- **Someone holding your unlocked phone or browser profile.** Remove a lost device from another one.
- **A pairing link in the wrong hands.** Whoever opens it first within 15 minutes gets that machine. Don't post links in chats.
- **The agents themselves.** They run as your user. Threads start supervised, so agents ask before changing files or running commands; "Full access" turns that off.
- **A compromised machine.** Someone who controls your computer controls its maevis.

## Telemetry

maevis sends no usage data or crash reports to anyone. It does download public files, such as updates and model prices. To show the icon of a website linked in a thread, the app you read it in asks Google for that domain's icon. Claude Code and Codex talk to their own providers, under their own terms.

To report a vulnerability, see [SECURITY.md](../SECURITY.md).
