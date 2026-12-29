# Relay protocol

`maevis.relay.v1`. The code is the specification: `relay/` is the relay, `packages/relay-link` both ends. This page explains how the parts fit.

## Layers

1. **HTTP API.** Machines, devices, invites and the device list, with bearer tokens. The relay stores only hashes of tokens.
2. **Relay sockets.** A machine keeps one WebSocket open (`/v1/host`). A device opens one per machine (`/v1/connect`). The relay gives each device connection a number and copies its messages to and from the machine's socket.
3. **Noise.** The device starts an IK handshake; the prologue binds the machine's id. The first message carries the device's hello: its name, its signing key, how long a device list it has seen, and the pairing secret when it has one. The machine's answer says whether it accepts the device and where its own list ends; the lists themselves follow inside the channel.
4. **Streams.** One encrypted channel carries many HTTP requests and WebSockets. Each stream has its own flow-control window (1 MiB) and chunks of at most 32 KiB, so a download can't delay a terminal.
5. **HTTP.** A machine has the address `https://<id>.machine.invalid`. `installTunnel` sends requests for such addresses into the channel, so the rest of the client uses ordinary `fetch` and `WebSocket`. `.invalid` never resolves: a request that misses the tunnel fails and reaches no one.

A browser subscribes to notifications with the relay's key (`GET /v1/push`) and tells each machine its subscription inside the channel. The machine encrypts each notification to it and posts it to `POST /v1/push`. The relay forwards only to known push services, at most 30 a minute per machine.

In a browser, pictures and frames don't go through `fetch` in the page. A service worker (`relay-worker.js`) catches them and asks an open page to load them through the channel.

## Pairing link

`https://<relay>/link#m=<machine id>&k=<machine key>&i=<invite>&s=<secret>&n=<name>`

The invite lets a new device register with the relay. The secret proves to the machine that the device saw the link. Both work once and expire after 15 minutes. A device the relay already knows, by its key, must also sign the invite with its signing key, so an invite can't be used to take its place.

## Device list

An append-only list of entries `{ body, sig }`. Each body holds the hash of the previous entry, and an Ed25519 signature by a device that was on the list before it. The exact signed bytes are stored, so encoding differences cannot break a signature. Machines also store what they accepted and compare it with what the relay and devices present. A list that is shorter than the stored one, or differs from it, is refused.

The relay checks new entries by the same rules, and lets only listed devices remove others. Machines and devices don't rely on that. A device that was removed without ever being on the list is named in the `unpair` field of a repeated `add-machine` entry: versions before 0.2.5 ignore the field.

## Compatibility

The API reports its protocol at `/v1/info`. A change that older clients can't follow needs a new protocol name.

Shared Noise test vectors are in `packages/relay-link/src/noise.vectors.json`.
