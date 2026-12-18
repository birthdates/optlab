import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

export function startServer(webDir: string, port = 4173): void {
  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://localhost:${port}`);
    let pathname = decodeURIComponent(reqUrl.pathname);
    if (pathname === "/") pathname = "/index.html";

    const safePath = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
    const fullPath = join(webDir, safePath);

    if (!fullPath.startsWith(webDir) || !existsSync(fullPath)) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const ext = extname(fullPath);
    res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream" });
    res.end(readFileSync(fullPath));
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`optlab studio running at http://localhost:${port}`);
  });
}
