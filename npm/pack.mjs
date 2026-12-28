// Makes the npm package: the finished app without its source code, in dist/routedock-<version>.tgz.
// npm run pack:npm              builds the app first
// npm run pack:npm -- --built   uses the build that is there
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, ".."), out = join(root, "dist", "routedock");
const json = (...p) => JSON.parse(readFileSync(join(root, ...p), "utf8"));
const npm = (args, cwd = root) => execFileSync("npm", args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
if (!process.argv.includes("--built")) npm(["run", "build"]);
const web = "apps/web/.next/standalone/apps/web";
for (const f of ["apps/server/dist/main.mjs", `${web}/server.js`]) if (!existsSync(join(root, f))) throw new Error(`${f} is missing. Run npm run pack:npm without --built.`);

// The same folders as in the source code, so that the scripts work in both.
rmSync(out, { recursive: true, force: true });
const copy = (from, to = from) => cpSync(join(root, from), join(out, to), { recursive: true });
for (const f of ["cli", "commands", "dev-db", "dev", "running", "setup-env", "start", "start-web", "web-env"]) copy(`scripts/${f}.mjs`);
for (const f of [web, "catalog", "packages/db/prisma/migrations", ".env.example", "LICENSE", "CHANGELOG.md"]) copy(f);
copy("apps/web/.next/static", `${web}/.next/static`);
copy("npm/README.md", "README.md");
chmodSync(join(out, "scripts/cli.mjs"), 0o755);

// The server and everything it uses become one file each, so npm has nothing to download besides this package.
const { metafile } = await build({
  absWorkingDir: root, bundle: true, platform: "node", target: "node24", format: "esm", metafile: true, logLevel: "error", legalComments: "none", outdir: out, outbase: root, outExtension: { ".js": ".mjs" },
  entryPoints: ["apps/server/dist/main.mjs", "apps/server/dist/cli.mjs", "scripts/migrate.mjs"], external: ["pg-native", "@opentelemetry/api", "cloudflare:sockets", "./web-env.mjs"],
  banner: { js: 'import { createRequire as routedockRequire } from "node:module"; const require = routedockRequire(import.meta.url);' },
});

// The web application needs these at run time. Next.js picked the files; sharp is only for resizing images, which RouteDock does not do.
const runtime = join(root, "apps/web/.next/standalone/node_modules"), unused = new Set(["sharp", "@img", "detect-libc", "semver"]), dependencies = {};
for (const top of readdirSync(runtime).filter((n) => !unused.has(n)).sort()) for (const name of top.startsWith("@") ? readdirSync(join(runtime, top)).map((n) => `${top}/${n}`) : [top]) {
  cpSync(join(runtime, name), join(out, "node_modules", name), { recursive: true, dereference: true });
  const file = join(out, "node_modules", name, "package.json"), p = JSON.parse(readFileSync(file, "utf8"));
  dependencies[name] = p.version;
  // Without these lists, npm does not add what was left out on purpose.
  for (const k of ["dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta", "devDependencies", "scripts"]) delete p[k];
  writeFileSync(file, `${JSON.stringify(p, null, 2)}\n`);
}
const main = json("package.json");
writeFileSync(join(out, "package.json"), `${JSON.stringify({
  name: "routedock", version: main.version, description: main.description, license: main.license, author: "Hrushikesh Jena", type: "module",
  keywords: ["ai", "llm", "gateway", "openai-compatible", "ai-models", "self-hosted", "ollama", "claude-code", "codex", "opencode"],
  bin: { routedock: "scripts/cli.mjs" }, engines: main.engines, os: ["darwin", "linux"],
  files: ["scripts", "apps", "catalog", "packages", ".env.example", "CHANGELOG.md", "THIRD_PARTY_LICENSES.txt"], dependencies, bundleDependencies: Object.keys(dependencies),
}, null, 2)}\n`);

// The package contains code and fonts of other projects, so their licences belong in it.
const seen = new Map();
const add = (at) => {
  const p = JSON.parse(readFileSync(join(at, "package.json"), "utf8")), id = `${p.name}@${p.version}`;
  if (seen.has(id) || p.name.startsWith("@types/")) return null;
  const file = readdirSync(at).find((f) => /^(licen[cs]e|ofl|copying)/i.test(f) && statSync(join(at, f)).isFile());
  seen.set(id, `${id}\nLicence: ${typeof p.license === "string" ? p.license : "see text"}\n\n${file ? readFileSync(join(at, file), "utf8").trim() : `This package contains no licence file. ${typeof p.repository === "string" ? p.repository : p.repository?.url ?? ""}`}`);
  return p;
};
const collect = (name, from) => {
  let dir = from;
  while (!existsSync(join(dir, "node_modules", name, "package.json"))) { const up = resolve(dir, ".."); if (up === dir) return; dir = up; }
  const at = join(dir, "node_modules", name);
  for (const d of Object.keys(add(at)?.dependencies ?? {})) collect(d, at);
};
for (const n of Object.keys(dependencies)) add(join(root, "node_modules", n));
for (const f of Object.keys(metafile.inputs)) { const at = /^.*node_modules\/(?:@[^/]+\/[^/]+|[^/]+)/.exec(f)?.[0]; if (at) add(join(root, at)); }
for (const n of Object.keys(json("apps/web/package.json").dependencies)) if (!n.startsWith("@routedock/")) collect(n, join(root, "apps/web"));
writeFileSync(join(out, "THIRD_PARTY_LICENSES.txt"), `RouteDock contains parts of these projects.\n\n${[...seen.entries()].sort().map(([, t]) => t).join(`\n\n${"-".repeat(80)}\n\n`)}\n`);

// The build notes the folder it was made in. Nobody else needs to know it, and nothing private may leave this computer.
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const spellings = [root, encodeURI(root), JSON.stringify(root).slice(1, -1), JSON.stringify(JSON.stringify(root)).slice(3, -3)];
const secret = existsSync(join(root, ".env")) ? readFileSync(join(root, ".env"), "utf8").split("\n").filter((l) => /(KEY|PASSWORD)\w*=./.test(l)).map((l) => l.slice(l.indexOf("=") + 1).trim()).filter((v) => v.length > 15) : [];
for (const f of files(out)) {
  const text = readFileSync(f, "latin1"), clean = spellings.reduce((t, s) => t.replaceAll(Buffer.from(s, "utf8").toString("latin1"), "/routedock"), text);
  if (clean !== text) writeFileSync(f, clean, "latin1");
  const bad = [homedir(), ...secret].find((s) => clean.includes(s));
  if (bad || /(^|\/)\.env$/.test(f)) throw new Error(`${relative(out, f)} contains something private, so no package was made.`);
}
mkdirSync(join(root, "dist"), { recursive: true });
npm(["pack", "--pack-destination", join(root, "dist"), "--loglevel", "warn"], out);
console.log(`\nTry it:     npm i -g "${join(root, "dist", `routedock-${main.version}.tgz`)}"\nPublish it: npm publish "${join(root, "dist", `routedock-${main.version}.tgz`)}"`);
