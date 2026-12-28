// Creates the documentation website in website/dist. Plain files: open index.html, or put the folder on any web server.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { COMMANDS, GROUPS, SITE } from "./pages.mjs";

const here = import.meta.dirname, root = resolve(here, ".."), src = join(here, "src"), dist = join(here, "dist");
const read = (f) => readFileSync(join(root, f), "utf8"), pkg = JSON.parse(read("package.json"));
const pages = GROUPS.flatMap((g) => g.pages.map((p) => ({ ...p, group: g.title }))).map((p, i) => ({ ...p, colour: `c${i % 6}` }));
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const problems = [], stop = () => { console.error(`The website was not built:\n- ${problems.join("\n- ")}`); process.exit(1); };

// 1. Commands. Their names and texts come from the routedock command itself.
const listed = COMMANDS.flatMap((g) => g.rows.map((r) => r[0]));
for (const g of COMMANDS) for (const [name, text] of g.rows) if (!text) problems.push(`website/pages.mjs names "${name}", which scripts/commands.mjs does not have.`);
const commandsMd = `# Commands\n\nType these in a terminal, in any folder.\n\n${COMMANDS.map((g) => `## ${g.title}\n\n| Command | What it does |\n|---|---|\n${g.rows.map(([n, d]) => `| \`${n}\` | ${d} |`).join("\n")}`).join("\n\n")}\n`;

// 2. Markdown to HTML, with the same heading anchors as GitHub.
const text = (html) => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
/** A whole file, or only some of its sections. Parts that lead to files for developers are left out by name. */
function pick(page) {
  let s = read(page.file);
  if (page.sections) {
    const parts = s.split(/^(?=## )/m), found = page.sections.map((name) => parts.find((x) => x.startsWith(`## ${name}\n`)) ?? (problems.push(`${page.file} has no section "${name}".`), ""));
    s = `# ${page.title}\n\n${found.map((x, i) => (i ? x : x.replace(/^## .*\n/, "").replace(/^### /gm, "## "))).join("\n")}`;
  }
  else s = s.replace(/^# .*/, `# ${page.title}`);
  for (const w of page.without ?? []) { if (!s.includes(w)) problems.push(`${page.file} no longer contains "${w}".`); s = w.startsWith(" ") ? s.replace(w, "") : s.split("\n").filter((l) => !l.startsWith(w)).join("\n"); }
  return s;
}
function render(page) {
  const source = page.markdown ?? (page.generated ? commandsMd : pick(page));
  const seen = new Map(), heads = [], ids = new Set();
  const html = micromark(source, { extensions: [gfm()], htmlExtensions: [gfmHtml()] })
    .replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_, n, inner) => {
      const base = slug(text(inner)), k = seen.get(base) ?? 0; seen.set(base, k + 1);
      const id = k ? `${base}-${k}` : base; ids.add(id); heads.push({ n: Number(n), id, text: text(inner) });
      return `<h${n} id="${id}">${inner}${n === "1" ? "" : `<a class="anchor" href="#${id}" aria-label="Link to this section">#</a>`}</h${n}>`;
    })
    .replace(/<table>/g, '<div class="table" tabindex="0" role="region" aria-label="@@"><table>').replace(/<\/table>/g, "</table></div>")
    .replace(/<th([^>]*)><\/th>/g, '<td$1><span class="sr">Empty</span></td>')
    .replace(/<td><\/td>/g, "<td><span class=\"sr\">None</span></td>")
    .replace(/<pre><code(?: class="language-(\w+)")?>([\s\S]*?)<\/code><\/pre>/g, (_, lang, code) => `<div class="code${lang === "bash" ? " cmd" : ""}"><pre tabindex="0"><code>${code.replace(/\n$/, "")}</code></pre><button type="button" class="copy">Copy</button></div>`);
  // A screen reader lists the tables, so each one is named after its section.
  let section = page.title; const count = new Map();
  const named = html.replace(/<h[1-6] id="([^"]+)">|aria-label="@@"/g, (all, id) => { if (id) { section = heads.find((h) => h.id === id).text; return all; } const n = (count.get(section) ?? 0) + 1; count.set(section, n); return `aria-label="${esc(`Table: ${section}${n > 1 ? `, ${n}` : ""}`)}"`; });
  return { html: named, heads, ids };
}
for (const p of pages) if (p.file && !existsSync(join(root, p.file))) problems.push(`${p.file} does not exist.`);
if (!problems.length) for (const p of pages) p.out = render(p);
if (problems.length) stop();

// 3. Links between files become links between pages. A link to nothing stops the build.
const byFile = new Map(pages.filter((p) => p.file).map((p) => [p.file, p])), images = new Set();
const link = (p) => p.out.html = p.out.html
  .replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, (all, href, inner) => {
    if (/^(https?:|mailto:)/.test(href)) return `<a href="${href}" rel="noopener">${inner}</a>`;
    const [path, hash] = href.split("#"), file = path ? posix.normalize(posix.join(p.file ? posix.dirname(p.file) : ".", path)) : p.file;
    const target = path ? byFile.get(file) : p;
    if (!target) { if (existsSync(join(root, file))) return inner; problems.push(`${p.file ?? p.slug}: "${href}" leads nowhere.`); return inner; }
    if (hash && !target.out.ids.has(hash)) problems.push(`${p.file ?? p.slug}: "${href}" names a section that does not exist.`);
    return `<a href="${path ? `${target.slug}.html` : ""}${hash ? `#${hash}` : ""}">${inner}</a>`;
  })
  .replace(/<img src="([^"]*)"/g, (_, s) => { const f = posix.normalize(posix.join(posix.dirname(p.file), s)); if (existsSync(join(root, f))) images.add(f); else problems.push(`${p.file}: image "${s}" is missing.`); return `<img loading="lazy" src="assets/${basename(f)}"`; });
if (!problems.length) pages.forEach(link);
if (problems.length) stop();

// 4. Search: one entry per section.
const index = [];
for (const p of pages) {
  const parts = p.out.html.split(/(?=<h[1-4] id=")/);
  for (const part of parts) {
    const h = /^<h[1-4] id="([^"]+)">([\s\S]*?)<\/h/.exec(part); if (!h) continue;
    const title = text(h[2].replace(/<a class="anchor"[\s\S]*$/, "")), body = text(part.replace(/^<h[\s\S]*?<\/h\d>/, "").replace(/<button[\s\S]*?<\/button>/g, "").replace(/<\/(td|th|li|p|pre)>/g, " ")).replace(/\s+/g, " ").trim();
    index.push([p.slug, p.title, h[1], title, body]);
  }
}

// 5. Pages.
const MARK = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 6v5a7 7 0 0 0 14 0V6"/><path d="M12 7.5V21"/><circle cx="12" cy="5" r="1.8" fill="currentColor" stroke="none"/></svg>';
// For search engines. Addresses must be complete there, so those lines appear only when the public address is known:
// ROUTEDOCK_SITE_URL=https://docs.example.com npm run site:build
const base = process.env.ROUTEDOCK_SITE_URL ? new URL(process.env.ROUTEDOCK_SITE_URL).href.replace(/\/*$/, "/") : null;
const today = new Date().toISOString().slice(0, 10), year = today.slice(0, 4), at = (file) => base + (file === "index.html" ? "" : file);
const person = { "@type": "Person", name: SITE.author }, publisher = { "@type": "Organization", name: SITE.publisher };
const json = (graph) => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c")}</script>`;
const head = ({ title, description, file, type = "article", index = true, extra = "" }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="keywords" content="${esc(SITE.keywords.join(", "))}">
<meta name="author" content="${esc(SITE.author)}">
<meta name="publisher" content="${esc(SITE.publisher)}">
<meta name="robots" content="${index ? "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" : "noindex"}">
<meta name="theme-color" content="${type === "website" ? "#c3d8df" : "#ffffff"}" media="(prefers-color-scheme: light)"><meta name="theme-color" content="${type === "website" ? "#c3d8df" : "#14222a"}" media="(prefers-color-scheme: dark)">
<meta property="og:site_name" content="${SITE.name}"><meta property="og:type" content="${type}"><meta property="og:locale" content="en_US">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}">${base && index ? `
<link rel="canonical" href="${at(file)}"><meta property="og:url" content="${at(file)}">
<meta property="og:image" content="${base}assets/share.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${SITE.name}: ${esc("AI models for the tools you already use")}"><meta name="twitter:image" content="${base}assets/share.jpg">` : ""}
<link rel="icon" href="assets/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="assets/icon-180.png">
<link rel="preload" href="assets/plex-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="assets/style.css">${extra}
</head>`;
const top = (home) => `<a class="skip" href="#main">Skip to content</a>
<header class="top"><a class="brand" href="index.html">${MARK}RouteDock</a>
<nav aria-label="Main"><a href="${home ? "" : "index.html"}#install">Install</a><a href="${home ? "" : "index.html"}#docs">Guides</a><a href="commands.html">Commands</a></nav>
<button type="button" class="find" data-search><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><span>Search the guides</span></button></header>`;
const foot = `<dialog class="search" aria-label="Search the guides"><form method="dialog"><input type="search" placeholder="Search the guides" aria-label="Search the guides" autocomplete="off" spellcheck="false"><button>Close</button></form><p class="hint" role="status"></p><ol></ol></dialog>
<script src="assets/search-index.js" defer></script><script src="assets/site.js" defer></script>`;
const box = (p, small = "") => `<a class="box ${p.colour}" href="${p.slug}.html"><strong>${esc(p.title)}</strong><span>${small || esc(p.summary)}</span></a>`;
const harbour = `<svg class="port" aria-hidden="true" viewBox="0 0 1440 190" preserveAspectRatio="xMidYMax slice">
<g fill="#b34a14"><path d="M330 40h190v9H330z"/><path d="M344 49h9v106h-9zM497 49h9v106h-9z"/></g><path d="M418 49v44M434 49v44" stroke="#0f1f29" stroke-width="2"/>
<path fill="#e8b33a" d="M396 93h60v24h-60z"/><path fill="#1f6b82" d="M366 131h60v24h-60z"/><path fill="#8b3a33" d="M428 131h60v24h-60z"/>
<path fill="#dfe6e6" d="M560 70h112v85H560z"/><path fill="#00618a" d="M572 54h88v16h-88z"/><path fill="#ffd98f" d="M572 82h14v14h-14zM594 82h14v14h-14zM638 82h14v14h-14zM572 106h14v14h-14zM616 106h14v14h-14zM638 106h14v14h-14zM594 130h14v14h-14zM616 130h14v14h-14z"/><path fill="#38596a" d="M616 82h14v14h-14zM594 106h14v14h-14zM572 130h14v14h-14zM638 130h14v14h-14z"/>
<path fill="#b9c6c8" d="M700 96h130v59H700z"/><path fill="#b34a14" d="M716 80h98v16h-98z"/><path fill="#ffd98f" d="M744 118h42v37h-42z"/>
<path fill="#dfe6e6" d="M862 74h76v81h-76z"/><path fill="#38607f" d="m856 74 44-20 44 20zM862 98h76v4h-76zM862 126h76v4h-76z"/>
<path fill="#0b171f" d="M270 155h720v35H270z"/><path fill="#e8b33a" d="M270 155h720v5H270z"/>
<g><path fill="#13262f" d="M1090 148h210l-22 27h-172z"/><path fill="#f1f3f0" d="M1108 112h30v36h-30z"/><path fill="#2b7d96" d="M1146 120h54v28h-54z"/><path fill="#e8b33a" d="M1204 120h54v28h-54z"/><path fill="#ffd98f" d="M1114 120h18v8h-18z"/></g>
<g><path fill="#b34a14" d="M80 154h120l-15 22H92z"/><path fill="#f1f3f0" d="M112 132h40v22h-40z"/><path fill="#ffd98f" d="M118 138h28v8h-28z"/></g>
<path fill="#0f1f29" d="M0 172h1440v18H0z"/></svg>`;
const footer = `<footer class="foot">${harbour}<p>© ${year} ${SITE.name} by ${esc(SITE.author)}</p></footer>`;
const nav = (now) => GROUPS.map((g) => `<h2>${g.title}</h2><ul>${g.pages.map((p) => `<li><a href="${p.slug}.html"${p.slug === now ? ' aria-current="page"' : ""}>${esc(p.title)}</a></li>`).join("")}</ul>`).join("");

rmSync(dist, { recursive: true, force: true }); mkdirSync(join(dist, "assets"), { recursive: true });
pages.forEach((p, i) => {
  const prev = pages[i - 1], next = pages[i + 1], toc = p.out.heads.filter((h) => h.n > 1 && h.n < 4 || (h.n === 1 && h !== p.out.heads[0]));
  const h1 = /^\s*<h1 id="([^"]+)">[\s\S]*?<\/h1>/.exec(p.out.html); if (!h1) throw new Error(`${p.slug} does not start with a title.`);
  const file = `${p.slug}.html`, crumbs = [["RouteDock", "index.html"], [p.title, file]];
  const graph = [{ "@type": "TechArticle", headline: p.title, name: p.heading, description: p.description, inLanguage: "en", dateModified: today, author: person, publisher, isPartOf: { "@type": "WebSite", name: SITE.name, ...(base && { url: base }) }, about: { "@type": "SoftwareApplication", name: SITE.name, applicationCategory: "DeveloperApplication" }, ...(base && { url: at(file), mainEntityOfPage: at(file), image: `${base}assets/share.jpg` }) },
    ...(base ? [{ "@type": "BreadcrumbList", itemListElement: crumbs.map(([name, f], k) => ({ "@type": "ListItem", position: k + 1, name, item: at(f) })) }] : [])];
  writeFileSync(join(dist, file), `${head({ title: p.heading, description: p.description, file, extra: json(graph) })}
<body class="doc">${top(false)}
<main id="main"><header class="lid ${p.colour}"><div><nav aria-label="Breadcrumb"><ol><li><a href="index.html">RouteDock</a></li><li><a href="index.html#docs">Guides</a></li><li aria-current="page">${esc(p.title)}</li></ol></nav><h1 id="${h1[1]}">${esc(p.title)}</h1><p>${esc(p.summary)}</p></div></header>
<div class="cols"><nav class="side" aria-label="Guides"><details><summary>All guides</summary>${nav(p.slug)}</details></nav>
<article class="prose">${p.out.html.slice(h1[0].length)}
<nav class="pager" aria-label="Previous and next guide">${prev ? box(prev, "Previous") : "<span></span>"}${next ? box(next, "Next") : ""}</nav></article>
${toc.length > 1 ? `<nav class="toc" aria-label="On this page"><h2>On this page</h2><ul>${toc.map((h) => `<li class="l${h.n}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join("")}</ul></nav>` : ""}</div></main>
${footer}${foot}</body></html>\n`);
});
// The containers of the 3D scene carry names from the reviewed catalog, one provider after the other.
const lists = readdirSync(join(root, "catalog/providers")).sort().map((f) => [...read(`catalog/providers/${f}`).matchAll(/^\s*- id: ["']?([\w.:/-]+)/gm)].map((m) => m[1])), models = [];
for (let i = 0; lists.some((l) => l[i]); i++) for (const l of lists) if (l[i]) models.push(l[i]);
const video = join(root, "media/RouteDock-walkthrough-2K.mp4"), hasVideo = existsSync(video);
const home = readFileSync(join(src, "home.html"), "utf8")
  .replace(/<!--video-->([\s\S]*?)<!--\/video-->/, (_, s) => (hasVideo ? s : ""))
  .replace("<!--docs-->", GROUPS.map((g) => `<h3>${g.title}</h3><ul class="stack">${g.pages.map((p) => `<li>${box(pages.find((x) => x.slug === p.slug))}</li>`).join("")}</ul>`).join(""))
  .replace(/<cmd>([\s\S]*?)<\/cmd>/g, (_, c) => `<div class="code cmd"><pre tabindex="0"><code>${esc(c)}</code></pre><button type="button" class="copy">Copy</button></div>`)
  .replace("<canvas>", () => `<canvas data-models="${esc(JSON.stringify(models))}">`)
  .replaceAll("{{version}}", pkg.version);
for (const [, line] of home.matchAll(/<(?:code|cmd|b)>((?:npm|routedock) [^<]+)</g)) if (!listed.includes(line) && !pkg.scripts[/^npm run (\S+)$/.exec(line)?.[1]]) { console.error(`home.html names "${line}", which does not exist.`); process.exit(1); }
for (const m of home.matchAll(/href="([a-z-]+)\.html(?:#([^"]+))?"/g)) { const p = pages.find((x) => x.slug === m[1]); if (m[1] !== "index" && (!p || (m[2] && !p.out.ids.has(m[2])))) { console.error(`home.html links to ${m[0]}, which does not exist.`); process.exit(1); } }
const about = [
  { "@type": "WebSite", name: SITE.name, description: SITE.description, inLanguage: "en", author: person, publisher, ...(base && { url: base }) },
  { "@type": "SoftwareApplication", name: SITE.name, description: SITE.description, applicationCategory: "DeveloperApplication", operatingSystem: "macOS", softwareVersion: pkg.version, isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, license: "https://opensource.org/license/mit", author: person, publisher, copyrightHolder: person, copyrightYear: Number(year),
    featureList: ["Compare AI models by price, context window and capabilities", "Connect provider accounts with encrypted API keys", "OpenAI-compatible gateway with streaming and tool calling", "Ready configuration for coding tools and agent frameworks", "Playground for up to four models"], ...(base && { url: base, image: `${base}assets/share.jpg`, screenshot: `${base}assets/models.png` }) },
  ...(base && hasVideo ? [{ "@type": "VideoObject", name: "RouteDock walkthrough", description: "From connecting an AI provider to connecting a coding tool with RouteDock.", thumbnailUrl: `${base}assets/poster.jpg`, contentUrl: `${base}assets/walkthrough.mp4`, uploadDate: statSync(video).mtime.toISOString() }] : []),
];
writeFileSync(join(dist, "index.html"), `${head({ title: SITE.title, description: SITE.description, file: "index.html", type: "website", extra: json(about) })}
<body class="home">${top(true)}${home}${footer}${foot}<script src="assets/harbour.js" defer></script></body></html>\n`);
writeFileSync(join(dist, "404.html"), `${head({ title: "Page not found | RouteDock", description: "This page does not exist.", file: "404.html", index: false })}
<body class="doc">${top(false)}<main id="main"><header class="lid c1"><div><h1>This page does not exist</h1><p>Search the guides, or <a href="index.html">go to the start page</a>.</p></div></header></main>${footer}${foot}</body></html>\n`);

// What robots read. The list of pages needs complete addresses as well.
const files = ["index.html", ...pages.map((p) => `${p.slug}.html`)];
writeFileSync(join(dist, "robots.txt"), `User-agent: *\nAllow: /\n${base ? `\nSitemap: ${base}sitemap.xml\n` : ""}`);
if (base) writeFileSync(join(dist, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.map((f) => `<url><loc>${at(f)}</loc><lastmod>${today}</lastmod></url>`).join("\n")}\n</urlset>\n`);
writeFileSync(join(dist, "llms.txt"), `# ${SITE.name}\n\n> ${SITE.description}\n\n${GROUPS.map((g) => `## ${g.title}\n\n${g.pages.map((p) => `- [${p.title}](${base ?? ""}${p.slug}.html): ${p.description}`).join("\n")}`).join("\n\n")}\n`);

writeFileSync(join(dist, "assets/search-index.js"), `window.DOCS=${JSON.stringify(index).replace(/</g, "\\u003c")};\n`);
for (const f of ["style.css", "site.js", "harbour.js"]) copyFileSync(join(src, f), join(dist, "assets", f));
copyFileSync(join(root, "apps/web/src/app/icon.svg"), join(dist, "assets/icon.svg"));
for (const f of ["share.jpg", "poster.jpg", "icon-180.png"]) copyFileSync(join(src, "media", f), join(dist, "assets", f));
for (const m of home.matchAll(/src="assets\/([\w-]+\.png)"/g)) images.add(`docs/images/${m[1]}`);
for (const f of images) copyFileSync(join(root, f), join(dist, "assets", basename(f)));
const fonts = join(root, "node_modules");
copyFileSync(join(fonts, "@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wdth-normal.woff2"), join(dist, "assets/plex-sans.woff2"));
copyFileSync(join(fonts, "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2"), join(dist, "assets/plex-mono.woff2"));
if (hasVideo) cpSync(video, join(dist, "assets/walkthrough.mp4"));
console.log(`Website built: ${pages.length + 1} pages, ${index.length} searchable sections, in ${dirname(join(dist, "x"))}`);
if (!base) console.log("Before you publish it, build it with its public address: ROUTEDOCK_SITE_URL=https://your-address npm run site:build");
