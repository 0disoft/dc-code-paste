import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";

const build = resolve("build");
const prefix = "/dc-code-paste/";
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
  if (!pathname.startsWith(prefix)) {
    response.writeHead(404).end();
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
    response
      .writeHead(200, {
        "Content-Type": contentTypes[extname(path)] ?? "application/octet-stream",
      })
      .end(request.method === "HEAD" ? undefined : body);
  } catch {
    response.writeHead(404).end();
  }
}).listen(Number(process.argv[2]), "127.0.0.1");
