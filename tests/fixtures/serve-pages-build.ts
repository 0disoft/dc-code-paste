import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";

const build = resolve("build");
const prefix = "/dc-code-paste/";
let serviceWorkerRevision = 0;
const contentTypes: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

// Read the uploaded artifact itself. Vite preview can also serve from its build internals.
await readFile(resolve(build, "index.html"));
createServer(async (request, response) => {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  if (request.method === "POST" && pathname === `${prefix}__test/service-worker-update`) {
    serviceWorkerRevision += 1;
    response.writeHead(204).end();
    return;
  }
  if (!pathname.startsWith(prefix)) {
    response.writeHead(404).end();
    return;
  }
  // Some engines emulate offline in the page while service worker fetch still reaches the network.
  if (request.headers.cookie?.split(/;\s*/).includes("dc-test-offline=true")) {
    response.destroy();
    return;
  }

  try {
    const relativePath = decodeURIComponent(pathname.slice(prefix.length));
    const path = resolve(
      build,
      relativePath.endsWith("/") || !relativePath ? `${relativePath}index.html` : relativePath,
    );
    if (!path.startsWith(`${build}${sep}`)) {
      response.writeHead(404).end();
      return;
    }
    const body = await readFile(path);
    const isServiceWorker = relativePath === "service-worker.js";
    response
      .writeHead(200, {
        "Content-Type": contentTypes[extname(path)] ?? "application/octet-stream",
        ...(isServiceWorker ? { "Cache-Control": "no-cache" } : {}),
      })
      .end(
        request.method === "HEAD"
          ? undefined
          : isServiceWorker && serviceWorkerRevision
            ? `${body.toString()}\n// Pages test update ${serviceWorkerRevision}\n`
            : body,
      );
  } catch {
    response.writeHead(404).end();
  }
}).listen(Number(process.argv[2]), "127.0.0.1");
