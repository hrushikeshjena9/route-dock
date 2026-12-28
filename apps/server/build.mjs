import { build } from "esbuild";

// Workspace packages are TypeScript source, so they are bundled. Everything from npm stays external.
const internal = /^@routedock\//;
await build({
  entryPoints: { main: "src/main.ts", cli: "src/cli.ts" }, outdir: "dist", bundle: true, platform: "node", target: "node24", format: "esm", sourcemap: true, outExtension: { ".js": ".mjs" },
  plugins: [{ name: "externals", setup(b) { b.onResolve({ filter: /^[^./]/ }, (a) => (a.kind === "entry-point" || internal.test(a.path) ? undefined : { path: a.path, external: true })); } }],
});
