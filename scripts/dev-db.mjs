// Runs a private PostgreSQL cluster in .data/postgres, next to the settings. It does not touch other databases on this computer.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { home, packaged, settings } from "./web-env.mjs";

const data = join(home, ".data", "postgres");
const port = settings().ROUTEDOCK_DEV_DB_PORT ?? "54329";
const candidates = [
  process.env.PG_BIN,
  ...["18", "17", "16"].flatMap((v) => [`/opt/homebrew/opt/postgresql@${v}/bin`, `/usr/local/opt/postgresql@${v}/bin`, `/usr/lib/postgresql/${v}/bin`]),
].filter(Boolean);
const bin = candidates.find((d) => existsSync(join(d, "initdb")));
if (!bin) {
  console.error("PostgreSQL was not found. Install it (macOS: brew install postgresql@18), or set PG_BIN, or point DATABASE_URL at your own server.");
  process.exit(1);
}
const env = { ...process.env, LC_ALL: "en_US.UTF-8" };
const run = (cmd, args) => execFileSync(join(bin, cmd), args, { stdio: "inherit", env });
const running = () => spawnSync(join(bin, "pg_ctl"), ["-D", data, "status"], { env }).status === 0;

const action = process.argv[2];
if (action === "stop") {
  if (existsSync(data) && running()) run("pg_ctl", ["-D", data, "stop", "-m", "fast"]);
  else console.log("The database is not running.");
} else if (action === "start") {
  if (!existsSync(join(data, "PG_VERSION"))) {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    run("initdb", ["-D", data, "-U", "routedock", "--auth=trust", "--encoding=UTF8", "--locale=C"]);
  }
  if (!running()) {
    // Listens on this computer only. No password is used, so it must never be exposed.
    run("pg_ctl", ["-D", data, "-w", "-l", join(home, ".data", "postgres.log"), "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`, "start"]);
  }
  // The user and database that .env names, which can still be the ones from before the project was renamed.
  const given = settings().DATABASE_URL ?? "", url = URL.canParse(given) && new URL(given).port === port ? new URL(given) : null;
  const users = new Set(["routedock", ...(url ? [decodeURIComponent(url.username)] : [])]), databases = new Set([url ? url.pathname.slice(1) : "routedock", ...(packaged ? [] : ["routedock_test"])]);
  const ask = (user, sql) => spawnSync(join(bin, "psql"), ["-h", "127.0.0.1", "-p", port, "-U", user, "-d", "postgres", "-tAc", sql], { env, encoding: "utf8" });
  const admin = [...users, "modeldock"].find((u) => ask(u, "select 1").status === 0);
  if (!admin) { console.error(`The database in .data/postgres does not accept a connection. See ${join(home, ".data", "postgres.log")}`); process.exit(1); }
  const as = ["-h", "127.0.0.1", "-p", port, "-U", admin], known = (sql) => ask(admin, sql).stdout.split("\n");
  const roles = known("select rolname from pg_roles"), existing = known("select datname from pg_database");
  for (const u of users) if (!roles.includes(u)) run("createuser", [...as, "--superuser", u]);
  for (const db of databases) if (!existing.includes(db)) run("createdb", [...as, db]);
  console.log(`The database is ready on 127.0.0.1:${port}`);
} else {
  console.error("Usage: node scripts/dev-db.mjs start|stop");
  process.exit(1);
}
