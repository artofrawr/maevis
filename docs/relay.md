# Host your own relay

The relay lets your phone, browser and desktop app reach your machines without open ports. Machines and devices connect out to it, and it passes encrypted traffic between them. It also serves the web client, so opening its address in a browser is enough to use maevis.

You need a server with a domain name and HTTPS. The relay uses little memory and one SQLite file.

## Run it

With Docker, from a checkout of this repository:

```sh
docker build -t maevis-relay .
docker run -d --name maevis-relay --restart unless-stopped \
  -p 127.0.0.1:7070:7070 -v maevis-relay:/data maevis-relay
docker logs maevis-relay
```

The log shows your **owner token** once. Keep it: it adds machines to the relay. `docker exec maevis-relay maevis-relay token` replaces it.

Without Docker, build the program with Go and the web client with Node:

```sh
go build -o maevis-relay ./cmd/maevis-relay
(cd apps/web && pnpm exec vp build)
./maevis-relay --data /var/lib/maevis-relay --web apps/web/dist
```

| Setting                    | Flag     | Default                                                                         |
| -------------------------- | -------- | ------------------------------------------------------------------------------- |
| `MAEVIS_RELAY_ADDR`        | `--addr` | `:7070`                                                                         |
| `MAEVIS_RELAY_DATA`        | `--data` | the current directory (`/data` in Docker)                                       |
| `MAEVIS_RELAY_WEB_DIR`     | `--web`  | none, so no web client (`/web` in Docker)                                       |
| `MAEVIS_RELAY_OWNER_TOKEN` |          | made on the first start; if you set your own, use at least 32 random characters |

### Put HTTPS in front

Browsers need HTTPS for the encryption maevis uses. The proxy must pass WebSockets. With Caddy that is the whole configuration:

```
relay.example.com {
	reverse_proxy 127.0.0.1:7070
}
```

With nginx, set `proxy_http_version 1.1`, pass the `Upgrade` and `Connection` headers, and raise `proxy_read_timeout` to an hour.

On Dokploy or a similar platform, deploy `deploy/relay.compose.yml` and point the domain at service `relay`, port 7070. It keeps the data in a volume; without one, every update forgets your machines and devices.

## Add a machine

On each computer that runs agents, [install maevis](user/install.md), then:

```sh
maevis service install
maevis relay setup relay.example.com
```

It asks for the owner token. The desktop app does the same in **Settings → Environments**.

## Add a device

```sh
maevis relay link
```

Open the link, or scan the QR code with the phone app. A link works once and for 15 minutes.

- Your **first device** is approved from the start.
- A **further device** can reach only the machine whose link it opened, until one of your approved devices approves it. Both show a code: approve only if they match.

Adding another machine works the same way: set it up, then open its link on one approved device. Your other approved devices see it too.

## Get notified

In the web client your relay serves, open **Settings → Environments → Notifications on this device**. You hear when an agent waits for you and, if you like, when a turn finishes that you haven't looked at. Quiet hours apply per device.

- On an iPhone or iPad, first add the page to your Home Screen from the share menu, and turn notifications on in the app that creates.
- The page must be served over HTTPS under a public name.
- The relay needs outgoing HTTPS to the browsers' push services (Google, Mozilla, Apple, Microsoft).
- The iPhone app does not get notifications from a self-hosted relay. Apple delivers those only for the app's publisher.

## Remove a device

On an approved device, open **Settings → Environments** and remove it. Its connections close at once and machines refuse it from then on. `maevis relay status` lists the devices a machine accepts.

### If you lose every device

No one is left to sign changes to the device list, so start it again:

1. Stop the relay and run `maevis-relay reset-devices` with the same data directory.
2. Start the relay.
3. Run `maevis relay setup --reset relay.example.com` on each machine, then `maevis relay link`.

## Remove a machine

On an approved device, open **Settings → Environments** and remove it under **Machines on …**. This works while the machine is offline or gone. Your other devices drop it too. To bring it back, run `maevis relay setup` on it again and open its link on an approved device.

## Back up and update

Back up `relay.db` in the data directory. It holds hashed tokens, names, public keys, the signed device list and the key that signs notifications, but no code or messages. To update, build the new image and replace the container. Machines and devices reconnect by themselves.

## When something doesn't work

- `maevis relay status` on the machine says whether it is connected, and why not.
- `https://relay.example.com/healthz` answers `ok` when the relay and its proxy work.
- If the page loads but nothing connects, the proxy probably isn't passing WebSockets.
