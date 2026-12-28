// Brings the database up to date in the npm package, which does not contain the Prisma command.
// It keeps the same records as "prisma migrate deploy", so both can be used on one database.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { root, settings } from "./web-env.mjs";

const dir = join(root, "packages/db/prisma/migrations"), db = new pg.Client({ connectionString: settings().DATABASE_URL });
await db.connect();
try {
  await db.query("select pg_advisory_lock(72707369)"); // The number that Prisma uses for the same purpose.
  await db.query(`create table if not exists "_prisma_migrations" (id varchar(36) primary key not null, checksum varchar(64) not null, finished_at timestamptz, migration_name varchar(255) not null, logs text, rolled_back_at timestamptz, started_at timestamptz not null default now(), applied_steps_count integer not null default 0)`);
  const { rows } = await db.query(`select migration_name, finished_at from "_prisma_migrations" where rolled_back_at is null`);
  const broken = rows.find((r) => !r.finished_at);
  if (broken) throw new Error(`An earlier update of the database stopped halfway: ${broken.migration_name}. Restore your backup, then start again.`);
  const names = readdirSync(dir).filter((n) => existsSync(join(dir, n, "migration.sql"))).sort();
  const newer = rows.find((r) => !names.includes(r.migration_name));
  if (newer) throw new Error("This database was used with a newer version of RouteDock. Update RouteDock: npm i -g routedock");
  for (const name of names.filter((n) => !rows.some((r) => r.migration_name === n))) {
    const sql = readFileSync(join(dir, name, "migration.sql"), "utf8");
    await db.query("begin");
    try {
      await db.query(sql);
      await db.query(`insert into "_prisma_migrations" (id, checksum, finished_at, migration_name, applied_steps_count) values ($1, $2, now(), $3, 1)`, [randomUUID(), createHash("sha256").update(sql).digest("hex"), name]);
      await db.query("commit");
    } catch (e) { await db.query("rollback"); throw new Error(`The database could not be updated (${name}): ${e.message}`, { cause: e }); }
  }
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await db.end(); }
