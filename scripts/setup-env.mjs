// Creates .env with a new master key. An existing file is never overwritten.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { home, packaged, root } from "./web-env.mjs";

const target = join(home, ".env");
const used = (port) => new Promise((done) => { const s = connect({ host: "127.0.0.1", port }); s.once("connect", () => { s.destroy(); done(true); }); s.once("error", () => done(false)); });
if (existsSync(target)) {
  console.log(".env already exists, so nothing was changed.");
} else {
  let text = readFileSync(join(root, ".env.example"), "utf8")
    .replace(/^ROUTEDOCK_MASTER_KEY=.*$/m, `ROUTEDOCK_MASTER_KEY=${randomBytes(32).toString("base64")}`)
    .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${randomBytes(24).toString("hex")}`);
  if (packaged) {
    // Without the lines for Docker and for the source code. The database gets a free port, because a copy of the source code can have its own.
    text = text.replace(/^# Copy with[^]*?(?=# PostgreSQL when)/, "# Settings of RouteDock. Restart it after a change.\n\n").replace(/^# PostgreSQL when.*$/m, "# The private database of RouteDock, or your own PostgreSQL server.").replace(/^# Private addresses for the Docker setup[^]*$/m, "");
    let port = 54329;
    while (await used(port)) port++;
    if (port !== 54329) text = text.replace(/^(DATABASE_URL=.*):54329\//m, `$1:${port}/`).replace(/^DATABASE_URL=.*$/m, `$&\nROUTEDOCK_DEV_DB_PORT=${port}`);
  }
  mkdirSync(home, { recursive: true, mode: 0o700 });
  writeFileSync(target, text, { mode: 0o600 });
  console.log("Created .env with a new master key. Keep a copy somewhere safe: stored credentials cannot be read without it.");
}
