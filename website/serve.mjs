// Shows website/dist on this computer only.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
const dist = join(import.meta.dirname, "dist"), port = Number(process.env.ROUTEDOCK_SITE_PORT ?? 3200);
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".mp4": "video/mp4" };
const server = createServer((req, res) => {
  let path;
  try { path = normalize(decodeURIComponent(new URL(req.url, "http://localhost").pathname)); } catch { res.writeHead(400).end(); return; }
  const file = join(dist, path.endsWith(sep) ? `${path}index.html` : path);
  if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(join(dist, "404.html"))); return; }
  const size = statSync(file).size, headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes", "cache-control": "no-cache" };
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? ""); // Browsers need this to jump around in the video.
  if (range && Number(range[1]) < size) {
    const start = Number(range[1]), end = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
    res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
    createReadStream(file, { start, end }).pipe(res);
  } else { res.writeHead(200, { ...headers, "content-length": size }); createReadStream(file).pipe(res); }
});
server.on("error", (e) => { console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use. Choose another: ROUTEDOCK_SITE_PORT=3201 npm run site` : e.message); process.exit(1); });
server.listen(port, "127.0.0.1", () => console.log(`Documentation website: http://localhost:${port}`));
