// Copy buttons, search and the "On this page" marker. The pages also work without this file.
(() => {
  const each = (s, f, el = document) => el.querySelectorAll(s).forEach(f);
  each(".copy", (b) => b.addEventListener("click", async () => {
    const code = b.parentElement.querySelector("code");
    try { await navigator.clipboard.writeText(code.textContent); b.textContent = "Copied"; } catch { getSelection().selectAllChildren(code); b.textContent = "Selected"; }
    setTimeout(() => { b.textContent = "Copy"; }, 1600);
  }));

  // "Start with step 1" travels through the scene. Every other link jumps, because the scene is long.
  const start = document.querySelector('.go a[href="#install"]');
  start?.addEventListener("click", (e) => { e.preventDefault(); history.pushState(null, "", "#install"); document.getElementById("install").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); });

  // On wide screens the page list is always visible, so it has to be open.
  const list = document.querySelector(".side details");
  if (list) { const wide = matchMedia("(min-width: 56.01rem)"), sync = () => { list.open = wide.matches; }; wide.addEventListener("change", sync); sync(); }

  const links = [...document.querySelectorAll(".toc a")];
  if (links.length) {
    const heads = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));
    const mark = () => { let k = 0; heads.forEach((h, i) => { if (h.getBoundingClientRect().top < 140) k = i; }); links.forEach((a, i) => a.classList.toggle("now", i === k)); };
    addEventListener("scroll", mark, { passive: true }); mark();
  }

  const dialog = document.querySelector(".search"), input = dialog.querySelector("input"), out = dialog.querySelector("ol"), hint = dialog.querySelector(".hint"), START = "Try “Ollama”, “backup” or “unknown price”.";
  const docs = (window.DOCS ?? []).map((d) => ({ d, title: d[3].toLowerCase(), page: d[1].toLowerCase(), body: d[4].toLowerCase() }));
  const words = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);
  function marked(el, text, ws) {
    const re = new RegExp(`(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "ig");
    text.split(re).forEach((part, i) => { if (i % 2) { const m = document.createElement("mark"); m.textContent = part; el.append(m); } else el.append(part); });
  }
  function find() {
    const ws = words(input.value); out.replaceChildren();
    if (!ws.length) { hint.textContent = START; return; }
    const phrase = ws.join(" ");
    const hits = docs.map((x) => {
      if (!ws.every((w) => x.title.includes(w) || x.body.includes(w) || x.page.includes(w))) return null;
      let score = 0; for (const w of ws) score += (x.title.includes(w) ? 10 : 0) + (x.page.includes(w) ? 3 : 0) + Math.min(4, x.body.split(w).length - 1);
      return { x, score: score + (x.title.includes(phrase) ? 12 : 0) + (x.body.includes(phrase) ? 5 : 0) };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
    hint.textContent = hits.length ? `${hits.length} ${hits.length === 1 ? "section" : "sections"} found` : "Nothing found. Try fewer or other words.";
    for (const { x: { d, body } } of hits.slice(0, 20)) {
      const li = document.createElement("li"), a = document.createElement("a"), b = document.createElement("b"), s = document.createElement("span"), p = document.createElement("p");
      a.href = `${d[0]}.html#${d[2]}`; marked(b, d[3], ws); if (d[3] !== d[1]) s.textContent = ` in ${d[1]}`;
      const at = Math.max(0, Math.min(...ws.map((w) => { const i = body.indexOf(w); return i < 0 ? 1e9 : i; }), 1e9) % 1e9 - 50);
      marked(p, `${at ? "…" : ""}${d[4].slice(at, at + 150)}${d[4].length > at + 150 ? "…" : ""}`, ws);
      a.append(b, s, p); li.append(a); out.append(li);
    }
  }
  const open = () => { if (dialog.open) return; dialog.showModal(); input.select(); find(); };
  each("[data-search]", (b) => b.addEventListener("click", open));
  input.addEventListener("input", find);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); out.querySelector("a")?.click(); } if (e.key === "ArrowDown") { e.preventDefault(); out.querySelector("a")?.focus(); } });
  out.addEventListener("keydown", (e) => { const to = e.key === "ArrowDown" ? document.activeElement.parentElement.nextElementSibling : e.key === "ArrowUp" ? document.activeElement.parentElement.previousElementSibling : undefined; if (to !== undefined) { e.preventDefault(); (to?.querySelector("a") ?? (e.key === "ArrowUp" ? input : null))?.focus(); } });
  out.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  addEventListener("keydown", (e) => { const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName); if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) { e.preventDefault(); open(); } });
})();
