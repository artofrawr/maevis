// Images, media and frames load outside the page's `fetch`. This hands their requests for
// machines behind a relay to a page, which holds the encrypted connection.
const HOST_SUFFIX = ".machine.invalid";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.hostname.endsWith(HOST_SUFFIX)) event.respondWith(tunnel(event));
});

async function tunnel(event) {
  const { request } = event;
  const own = event.clientId ? await self.clients.get(event.clientId) : null;
  const pages = await self.clients.matchAll({ type: "window" });
  // A worker's or a frame's own client can't answer; any open page of the app can.
  const page = pages.find((client) => client.id === own?.id) ?? pages[0];
  if (page === undefined) return Response.error();
  const body =
    request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
  const { port1, port2 } = new MessageChannel();
  return await new Promise((resolve) => {
    let controller;
    const timer = setTimeout(() => resolve(Response.error()), 30_000);
    port1.onmessage = ({ data }) => {
      if (data.type === "head") {
        clearTimeout(timer);
        const stream = data.empty
          ? null
          : new ReadableStream(
              {
                start: (value) => {
                  controller = value;
                },
                pull: () => port1.postMessage("pull"),
                cancel: () => port1.postMessage("cancel"),
              },
              { highWaterMark: 0 },
            );
        resolve(new Response(stream, { status: data.status, headers: data.headers }));
      } else if (data.type === "chunk") {
        controller?.enqueue(data.bytes);
      } else if (data.type === "end") {
        controller?.close();
        port1.close();
      } else {
        clearTimeout(timer);
        controller?.error(new TypeError("The machine could not be reached."));
        resolve(Response.error());
        port1.close();
      }
    };
    page.postMessage(
      {
        type: "maevis-relay-fetch",
        url: request.url,
        method: request.method,
        headers: [...request.headers],
        body,
      },
      [port2, ...(body === null ? [] : [body])],
    );
  });
}

// Notifications come from the user's machines, encrypted to this browser.
self.addEventListener("push", (event) => event.waitUntil(notify(event)));

async function notify(event) {
  let news;
  try {
    news = event.data.json();
  } catch {
    news = { title: "maevis", body: "", tag: "maevis", path: "/" };
  }
  // Safari withdraws permission from a page that gets a push and shows nothing.
  const mustShow = /safari/i.test(navigator.userAgent) && !/chrom/i.test(navigator.userAgent);
  const pages = await self.clients.matchAll({ type: "window" });
  if (!mustShow && pages.some((client) => client.focused)) return;
  await self.registration.showNotification(news.title, {
    body: news.body,
    tag: news.tag,
    // A second request on the same thread must sound again.
    renotify: true,
    icon: "/icon-192x192.png",
    data: { path: news.path },
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data?.path ?? "/"));
});

async function open(path) {
  const url = new URL(path, self.location.origin);
  if (url.origin !== self.location.origin) return;
  const pages = await self.clients.matchAll({ type: "window" });
  const page = pages.find((client) => client.focused) ?? pages[0];
  if (page === undefined) {
    await self.clients.openWindow(url.href);
    return;
  }
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A service worker's client takes no origin.
  page.postMessage({ type: "maevis-open", path: url.pathname });
  await page.focus();
}
