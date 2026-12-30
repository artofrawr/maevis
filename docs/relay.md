# Host your own relay

The relay is how your phone, browser and desktop app reach your computers, and how your computers reach each other. Nothing needs an open port: computers and devices connect out to the relay, and it passes encrypted traffic between them. It also serves the web client, so opening its address in a browser is enough to use maevis.

You need a server with a domain name and HTTPS. The relay uses little memory and one SQLite file.

## Run it

With Docker, from a checkout of this repository:

```sh
docker build -t maevis-relay .
docker run -d --name maevis-relay --restart unless-stopped \
  -p 127.0.0.1:7070:7070 -v maevis-relay:/data maevis-relay
docker logs maevis-relay
```

The log shows your **owner token** once. Keep it: it adds your first computer to the relay. `docker exec maevis-relay maevis-relay token` replaces it.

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

On Dokploy or a similar platform, deploy `deploy/relay.compose.yml` and point the domain at service `relay`, port 7070. It keeps the data in a volume; without one, every update forgets your computers and devices.

## Add your first computer

On a Mac, open Maevis, go to **Settings → Environments**, and enter the relay's address and the owner token. The app joins too, as your first device.

Or [install the command line](user/install.md#command-line) and run:

```sh
maevis up
```

It asks for the same two things, keeps maevis running in the background, and joins the relay. Then it shows a link and a QR code for your first device.

## Add a device

A device is a phone, a browser or a desktop app. Choose **Add a device** in **Settings → Environments**, or run `maevis pair` on a computer that is on the relay. Open the link on the new device, or scan the QR code with the phone app. A link works once and for 15 minutes.

- Your **first device** is approved from the start. If you set up the relay in the app, that is the app itself.
- **Every further device** needs approval. Until then it can use only the computer whose link it opened. It shows a code, and **Settings → Environments** on your approved devices shows the same one: compare them, then approve. After that it can use all your computers.

## Add another computer

1. On an approved device, open **Settings → Environments** and choose **Add a computer**. It shows one command.
2. Install maevis on the new computer and run the command there:

   ```sh
   maevis up '<join link>'
   ```

   In the Mac app, paste the link where it asks for a relay address or join link.

3. The screen on your device says when the computer has arrived. Your other approved devices then see it too.

The join link brings its own access, so you don't need the owner token. It works once and for 15 minutes. The device that made the link also puts the computer on your device list. If you close the app before the computer arrives, open it again on that device within a day.

## Get notified

In the web client your relay serves, open **Settings → Environments → Notifications on this device**. You hear when an agent waits for you and, if you like, when a turn finishes that you haven't looked at. Quiet hours apply per device.

- On an iPhone or iPad, first add the page to your Home Screen from the share menu, and turn notifications on in the app that creates.
- The page must be served over HTTPS under a public name.
- The relay needs outgoing HTTPS to the browsers' push services (Google, Mozilla, Apple, Microsoft).
- The iPhone app does not get notifications from a self-hosted relay. Apple delivers those only for the app's publisher.

## Remove a device

On an approved device, open **Settings → Environments** and remove it. Its connections close at once and your computers refuse it from then on. `maevis relay status` lists the devices a computer accepts.

### If you lose every device

No one is left to sign changes to the device list, so start it again:

1. Stop the relay and run `maevis-relay reset-devices` with the same data directory.
2. Start the relay.
3. Run `maevis relay setup --reset relay.example.com` on each computer, then `maevis pair`.

## Remove a computer

On an approved device, open **Settings → Environments**, find it under **Computers**, and choose **Remove…**. This works while it is offline or gone. Your other devices drop it too, and your other computers refuse it. To bring it back, [add it again](#add-another-computer).

## Back up and update

Back up `relay.db` in the data directory. It holds hashed tokens, names, public keys, the signed device list and the key that signs notifications, but no code or messages. To update, build the new image and replace the container. Computers and devices reconnect by themselves.

## When something doesn't work

- `maevis relay status` on the computer says whether it is connected, and why not.
- `https://relay.example.com/healthz` answers `ok` when the relay and its proxy work.
- If the page loads but nothing connects, the proxy probably isn't passing WebSockets.
- If **Add a computer** says to update your relay, build the new image and replace the container.
