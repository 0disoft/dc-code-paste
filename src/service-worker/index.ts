import { version } from "$app/env";
import { assets, immutable } from "$app/manifest";

declare const self: ServiceWorkerGlobalScope;

const scope = new URL(self.registration.scope);
const cachePrefix = `dc-code-paste:${scope.pathname}:`;
const cacheName = cachePrefix + version;
const appUrl = (path: string) => new URL(path.replace(/^\//, ""), scope).href;
const immutableUrls = new Set(immutable.map(({ path }) => appUrl(path)));
const immutablePath = new URL("_app/immutable/", scope).pathname;
const favicon = assets.find(({ path }) => path === "favicon.svg");
const shellVersion = `<meta name="dc-app-version" content="${version}"`;
let repairing: Promise<void> | undefined;

async function populateCache(cache: Cache, shell: Response) {
  if (
    !shell.ok ||
    shell.redirected ||
    !shell.headers.get("content-type")?.includes("text/html") ||
    !(await shell.clone().text()).includes(shellVersion)
  )
    throw new Error("Offline shell does not match the worker build");
  const manifest = await fetch(appUrl("offline-optional.json"), { cache: "no-store" });
  if (!manifest.ok) throw new Error("Offline asset list is unavailable");
  const optional = new Set<string>(((await manifest.json()) as string[]).map(appUrl));
  const urls = [...immutableUrls].filter((url) => !optional.has(url));
  if (favicon) urls.push(appUrl(favicon.path));
  await cache.addAll(urls.map((url) => new Request(url, { cache: "reload", redirect: "error" })));
  // A cached shell signals that its startup assets are ready.
  await cache.put(scope.href, shell);
}

async function install() {
  const cache = await caches.open(cacheName);
  try {
    const shell = await fetch(scope.href, { cache: "reload", redirect: "error" });
    await populateCache(cache, shell);
  } catch (error) {
    await caches.delete(cacheName);
    throw error;
  }
}

async function activate() {
  const versions = (await caches.keys()).filter((name) => name.startsWith(cachePrefix));
  // The previous generation still serves hashed assets to tabs left open during an update.
  const previous = versions.slice(0, Math.max(0, versions.indexOf(cacheName) - 1));
  await Promise.all(previous.map((name) => caches.delete(name)));
  if (versions.length === 1) await self.clients.claim();
}

function openCache() {
  return caches.open(cacheName).catch(() => undefined);
}

async function navigation(request: Request) {
  const cache = await openCache();
  const cached = await cache?.match(scope.href).catch(() => undefined);
  if (cached) return { response: cached };

  const response = await fetch(request);
  if (cache && response.ok && !response.redirected) {
    repairing ??= populateCache(cache, response.clone()).finally(() => {
      repairing = undefined;
    });
    return { response, repair: repairing };
  }
  return { response };
}

async function cachedAsset(request: Request) {
  const cache = await openCache();
  return (await cache?.match(request).catch(() => undefined)) ?? fetch(request);
}

async function immutableAsset(request: Request) {
  const cache = await openCache();
  const cached = await cache?.match(request).catch(() => undefined);
  if (cached) return cached;

  if (!immutableUrls.has(request.url)) {
    const versions = (await caches.keys().catch(() => [])).filter((name) =>
      name.startsWith(cachePrefix),
    );
    const previous = versions[versions.indexOf(cacheName) - 1];
    if (previous) {
      const response = await caches
        .open(previous)
        .then((cache) => cache.match(request))
        .catch(() => undefined);
      if (response) return response;
    }
    return fetch(request);
  }

  const response = await fetch(request);
  if (
    cache &&
    response.ok &&
    !response.redirected &&
    !response.headers.get("content-type")?.includes("text/html")
  ) {
    await cache.put(request, response.clone()).catch(() => {
      // A quota failure still leaves the asset usable for the current request.
    });
  }
  return response;
}

self.addEventListener("install", (event) => event.waitUntil(install()));
self.addEventListener("activate", (event) => event.waitUntil(activate()));
self.addEventListener("message", (event) => {
  if (event.data === "activate-saved-update") event.waitUntil(self.skipWaiting());
});
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  if (request.mode === "navigate" && url.pathname === scope.pathname) {
    const result = navigation(request);
    event.respondWith(result.then(({ response }) => response));
    event.waitUntil(
      result
        .then(({ repair }) => repair)
        .catch(() => {
          // A failed repair leaves this online response usable and can be retried on the next visit.
        }),
    );
  } else if (url.pathname.startsWith(immutablePath)) {
    event.respondWith(immutableAsset(request));
  } else if (favicon && url.href === appUrl(favicon.path)) {
    event.respondWith(cachedAsset(request));
  }
});
