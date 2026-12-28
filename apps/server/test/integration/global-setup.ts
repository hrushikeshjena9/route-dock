import { execFileSync } from "node:child_process";
import { join } from "node:path";

export const TEST_DB = process.env["ROUTEDOCK_TEST_DATABASE_URL"] ?? "postgresql://routedock@127.0.0.1:54329/routedock_test";

/** Rebuilds the test database, and refuses to touch one that is not clearly for tests. */
export default function setup() {
  if (!new URL(TEST_DB).pathname.includes("test")) throw new Error("The integration tests erase their database, so its name must contain \"test\".");
  const cwd = join(import.meta.dirname, "../../../../packages/db");
  execFileSync("npx", ["prisma", "db", "execute", "--stdin"], { cwd, env: { ...process.env, DATABASE_URL: TEST_DB }, input: "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;" });
  execFileSync("npx", ["prisma", "migrate", "deploy"], { cwd, env: { ...process.env, DATABASE_URL: TEST_DB }, stdio: "ignore" });
}
