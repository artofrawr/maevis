# Relay protocol

`maevis.relay.v1`. The code is the specification: `relay/` is the relay, `packages/relay-link` both ends. This page explains how the parts fit.

## Layers

1. **HTTP API.** Machines, devices, invites and the device list, with bearer tokens. The relay stores only hashes of tokens.
2. **Relay sockets.** A machine keeps one WebSocket open (`/v1/host`). A device, or [another machine](#between-machines), opens one per machine (`/v1/connect`). The relay gives each device connection a number and copies its messages to and from the machine's socket.
3. **Noise.** The device starts an IK handshake; the prologue binds the machine's id. The first message carries the device's hello: its name, its signing key, how long a device list it has seen, and the pairing secret when it has one. The machine's answer says whether it accepts the device and where its own list ends; the lists themselves follow inside the channel.
4. **Streams.** One encrypted channel carries many HTTP requests and WebSockets. Each stream has its own flow-control window (1 MiB) and chunks of at most 32 KiB, so a download can't delay a terminal.
5. **HTTP.** A machine has the address `https://<id>.machine.invalid`. `installTunnel` sends requests for such addresses into the channel, so the rest of the client uses ordinary `fetch` and `WebSocket`. `.invalid` never resolves: a request that misses the tunnel fails and reaches no one.

A browser subscribes to notifications with the relay's key (`GET /v1/push`) and tells each machine its subscription inside the channel. The machine encrypts each notification to it and posts it to `POST /v1/push`. The relay forwards only to known push services, at most 30 a minute per machine.

In a browser, pictures and frames don't go through `fetch` in the page. A service worker (`relay-worker.js`) catches them and asks an open page to load them through the channel.

## Pairing link

`https://<relay>/link#m=<machine id>&k=<machine key>&i=<invite>&s=<secret>&n=<name>`

The invite lets a new device register with the relay. The secret proves to the machine that the device saw the link. Both work once and expire after 15 minutes. A device the relay already knows, by its key, must also sign the invite with its signing key, so an invite can't be used to take its place.

## Join link

`https://<relay>/join#i=<invite>&s=<secret>&l=<length>.<root>.<hash>`

An approved device makes this link for a new computer. `l` is the head of its device list: how many entries the list has, and the hashes of its first and last one.

1. The device asks the relay for a machine invite (`POST /v1/machine-invites`). The relay gives one only to a device on the list. It works once, for 15 minutes, and ends early when a device is removed. The device makes the secret itself and remembers it for a day.
2. The new computer enrolls (`POST /v1/machines`) with the invite in place of the owner token. It sends its name, its key and a proof: `HMAC-SHA256(secret, "maevis machine join v1\n<key>\n<name>")`.
3. The computer reads the device list from the relay and takes it only if it contains the head in the link. It needs no pairing to know which devices to accept.
4. The relay lists the proof with the machine. The device that made the link computes the proof for the listed name and key. If they match, it signs an `add-machine` entry, and every other device and machine accepts the computer from that entry.

The relay sees the invite and the proof, never the secret. A machine that shows up with another key or name has no valid proof, and the device doesn't sign it.

## Device list

An append-only list of entries `{ body, sig }`. Each body holds the hash of the previous entry, and an Ed25519 signature by a device that was on the list before it. The exact signed bytes are stored, so encoding differences cannot break a signature. Machines also store what they accepted and compare it with what the relay and devices present. A list that is shorter than the stored one, or differs from it, is refused.

The relay checks new entries by the same rules, and lets only listed devices remove others. Machines and devices don't rely on that. A device that was removed without ever being on the list is named in the `unpair` field of a repeated `add-machine` entry: versions before 0.2.5 ignore the field.

## Between machines

Machines on the device list may open channels to each other. A machine uses its relay token and its own Noise key for `/v1/connect`, where a device would use its own.

- The relay only connects the two. The answering machine looks for the caller's key among the machines on its device list, and refuses it if the key isn't there or if it isn't on the list itself.
- A channel gives a machine no access. The answering machine attaches no session to its requests. It keeps their `Authorization` header and judges it like any other, so a request needs a credential that the answering machine issued. From a device it drops that header.
- A machine can't sign a device list, and others ignore one it offers. Lists come only from the relay and from devices.
- When a machine is removed from the list, the others close its channels and refuse new ones. The relay forgets its token and closes its sockets.

[Machine links](user/remote-access.md#link-computers) use this.

## Compatibility

The API reports its protocol at `/v1/info`. A change that older clients can't follow needs a new protocol name. Join links and channels between machines need a relay and machines newer than 0.2.5; everything else works with older ones.

Shared Noise test vectors are in `packages/relay-link/src/noise.vectors.json`.
