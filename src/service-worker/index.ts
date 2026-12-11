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

async function install() {
  const manifest = await fetch(appUrl("offline-optional.json"), { cache: "no-store" });
  if (!manifest.ok) throw new Error("Offline asset list is unavailable");
  const optional = new Set<string>(((await manifest.json()) as string[]).map(appUrl));
  const urls = [scope.href, ...[...immutableUrls].filter((url) => !optional.has(url))];
  if (favicon) urls.push(appUrl(favicon.path));
  const cache = await caches.open(cacheName);
  try {
    await cache.addAll(urls.map((url) => new Request(url, { cache: "reload", redirect: "error" })));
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

async function cachedAsset(request: Request, key = request.url) {
  const cache = await caches.open(cacheName);
  return (await cache.match(key)) ?? fetch(request);
}

async function immutableAsset(request: Request) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  if (!immutableUrls.has(request.url)) {
    const versions = (await caches.keys()).filter((name) => name.startsWith(cachePrefix));
    const previous = versions[versions.indexOf(cacheName) - 1];
    if (previous) {
      const response = await (await caches.open(previous)).match(request);
      if (response) return response;
    }
    return fetch(request);
  }

  const response = await fetch(request);
  if (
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
    event.respondWith(cachedAsset(request, scope.href));
  } else if (url.pathname.startsWith(immutablePath)) {
    event.respondWith(immutableAsset(request));
  } else if (favicon && url.href === appUrl(favicon.path)) {
    event.respondWith(cachedAsset(request));
  }
});
