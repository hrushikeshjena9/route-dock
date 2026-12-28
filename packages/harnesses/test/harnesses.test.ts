import { execFileSync, spawnSync } from "node:child_process";
import { parse as parseToml } from "smol-toml";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { CAPABILITIES, PLATFORMS } from "@routedock/contracts";
import type { GeneratedFile } from "@routedock/contracts";
import { checkCompatibility, generateSetup, harnessById, HARNESSES } from "../src";
import type { HarnessInput } from "../src";
import { powershellQuote, shellQuote } from "../src/write";

const python = spawnSync("python3", ["--version"]).status === 0;
const all = Object.fromEntries(CAPABILITIES.map((c) => [c, "supported"])) as HarnessInput["model"]["capabilities"];
const model: HarnessInput["model"] = {
  id: "openai/example-1", providerModelId: "example-1", providerId: "openai", providerName: "OpenAI", name: "Example 1", contextWindow: 200_000, maxOutputTokens: 32_000,
  capabilities: all, inputModalities: ["text"], lifecycle: "active",
};
const base: HarnessInput = {
  mode: "gateway", platform: "macos", origin: "http://localhost:4100", providerKeyVariable: "OPENAI_API_KEY", reasoningCache: true, model,
  endpoints: [{ format: "chat_completions", baseUrl: "http://localhost:4100/v1" }, { format: "responses", baseUrl: "http://localhost:4100/v1" }],
};
const claude: HarnessInput = {
  ...base, model: { ...model, id: "anthropic/claude-example", providerModelId: "claude-example", providerId: "anthropic", providerName: "Anthropic" },
  endpoints: [{ format: "chat_completions", baseUrl: "http://localhost:4100/v1" }, { format: "messages", baseUrl: "http://localhost:4100" }],
};
const inputFor = (id: string): HarnessInput => (id === "claude-code" ? claude : id === "grok-build-desktop" ? { ...base, endpoints: [{ format: "chat_completions", baseUrl: "https://dock.example.com/v1" }] } : base);
const h = (id: string) => harnessById(id)!;

function parse(f: GeneratedFile): unknown {
  switch (f.language) {
    case "json": return JSON.parse(f.content);
    case "toml": return parseToml(f.content);
    case "yaml": return parseYaml(f.content);
    case "typescript": {
      const out = ts.transpileModule(f.content, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
      expect(out.diagnostics).toEqual([]);
      return out.outputText;
    }
    case "python": return python ? execFileSync("python3", ["-I", "-c", "import ast,sys; print(ast.dump(ast.parse(sys.stdin.read())))"], { input: f.content }).toString() : null;
    default: throw new Error(`No parser for ${f.language}`);
  }
}
const configurable = HARNESSES.filter((a) => a.generate);

describe.each(configurable.map((a) => a.manifest.id))("%s", (id) => {
  it.each(PLATFORMS)("generates files that parse on %s", (platform) => {
    const { compatibility, setup } = generateSetup(h(id), { ...inputFor(id), platform });
    expect(compatibility.issues.filter((i) => i.level === "blocked")).toEqual([]);
    expect(setup!.files.length + setup!.fields.length).toBeGreaterThan(0);
    for (const f of setup!.files) expect(parse(f)).toBeTruthy();
    expect(setup!.steps.length).toBeGreaterThan(0);
    expect(setup!.verify.length).toBeGreaterThan(0);
  });

  it("matches its snapshot", () => {
    const { setup } = generateSetup(h(id), inputFor(id));
    expect({ files: setup!.files.map((f) => ({ path: f.path, content: f.content })), fields: setup!.fields }).toMatchSnapshot();
  });

  it("keeps hostile names inside their strings", () => {
    const evil = `x"'\`$(touch /tmp/pwned)\${HOME}\\\n]\n[evil]\nkey: "injected"\n"""; import os #'} 😀\u2028`;
    const input = inputFor(id);
    const { setup } = generateSetup(h(id), { ...input, model: { ...input.model, id: `${input.model.id}${evil}`, providerModelId: `${input.model.providerModelId}${evil}`, name: evil } });
    const clean = generateSetup(h(id), input).setup;
    if (!setup) return; // Refused outright, which is safe too.
    setup.files.forEach((f, i) => {
      const a = parse(f), b = parse(clean!.files[i]!);
      if (typeof a === "object") expect(shape(a, evil)).toEqual(shape(b, evil));
    });
    for (const c of [...setup.steps, ...setup.verify]) if (c.command) expect(c.command.includes("\n[evil]") ? /'[^]*\[evil\][^]*'/.test(c.command) : true).toBe(true);
  });
});
/** The structure without the values: injected keys would change it. */
function shape(v: unknown, evil: string): unknown {
  if (Array.isArray(v)) return v.map((x) => shape(x, evil));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(evil, ""), shape(x, evil)]));
  return typeof v;
}

describe("exact values", () => {
  const content = (id: string, i = inputFor(id)) => generateSetup(h(id), i).setup!.files[0]!;
  it("Claude Code gets the address without /v1 and a bare model name", () => {
    expect(JSON.parse(content("claude-code").content)).toEqual({ env: { ANTHROPIC_BASE_URL: "http://localhost:4100", ANTHROPIC_MODEL: "claude-example" } });
  });
  it("Codex writes top-level keys before the first table", () => {
    const c = content("codex").content;
    expect(c.indexOf("model_provider =")).toBeLessThan(c.indexOf("["));
    expect(parseToml(c)).toEqual({ model: "example-1", model_provider: "routedock", model_providers: { routedock: { name: "RouteDock", base_url: "http://localhost:4100/v1", wire_api: "responses", env_key: "ROUTEDOCK_API_KEY" } } });
  });
  it("CrewAI, LiteLLM and Aider keep the gateway's own openai/ prefix", () => {
    expect(content("crewai").content).toContain("\"openai/openai/example-1\"");
    expect(parseYaml(content("litellm").content).model_list[0].litellm_params.model).toBe("openai/openai/example-1");
    expect(parseYaml(content("aider").content).model).toBe("openai/openai/example-1");
  });
  it("leaves unknown limits out and never invents them", () => {
    const unknown = { ...base, model: { ...model, contextWindow: null, maxOutputTokens: null } };
    expect(content("opencode", unknown).content).not.toContain("limit");
    expect(content("grok-build-cli", unknown).content).not.toContain("context_window");
    expect(content("llamaindex", unknown).content).toContain("TODO");
    expect(generateSetup(h("zed"), unknown).setup).toBeNull();
  });
  it("settings files that may already exist are merged and not offered as a download", () => {
    for (const a of configurable.filter((x) => x.manifest.kind === "coding")) for (const f of generateSetup(a, inputFor(a.manifest.id)).setup!.files) expect(f).toMatchObject({ mode: "merge", downloadable: false });
  });
  it("direct mode uses the provider's variable and its own model name", () => {
    const direct: HarnessInput = { ...base, mode: "direct", model: { ...model, id: "example-1" }, endpoints: [{ format: "responses", baseUrl: "https://api.openai.com/v1" }, { format: "chat_completions", baseUrl: "https://api.openai.com/v1" }] };
    const c = content("opencode", direct);
    expect(c.content).toContain("OPENAI_API_KEY");
    expect(c.content).not.toContain("ROUTEDOCK");
    expect(JSON.parse(content("zed", direct).content).language_models.openai_compatible["openai-direct"]).toBeTruthy();
    expect(generateSetup(h("zed"), direct).setup!.environment[0]!.name).toBe("OPENAI_DIRECT_API_KEY");
  });
  it("no command contains a key or an example of one", () => {
    for (const a of configurable) {
      const s = JSON.stringify(generateSetup(a, inputFor(a.manifest.id)).setup);
      expect(s).not.toMatch(/rdk_|mdk_|sk-|=<|your-key/i);
    }
  });
});

describe("compatibility checks", () => {
  const find = (id: string, i: HarnessInput, check: string) => checkCompatibility(h(id), i).issues.filter((x) => x.check === check);
  const caps = (c: Partial<HarnessInput["model"]["capabilities"]>) => ({ ...base, model: { ...model, capabilities: { ...all, ...c } } });
  it("format: blocks when no route exists, reports translation", () => {
    expect(checkCompatibility(h("claude-code"), base).ok).toBe(false);
    expect(checkCompatibility(h("codex"), { ...base, endpoints: [base.endpoints[0]!] }).ok).toBe(false);
    expect(find("opencode", { ...claude }, "format")[0]).toMatchObject({ level: "info" });
  });
  it("Codex is blocked for other providers and Claude Code for other models", () => {
    expect(checkCompatibility(h("codex"), { ...base, model: { ...model, providerId: "xai" } }).ok).toBe(false);
    expect(find("claude-code", { ...base, endpoints: claude.endpoints }, "format")[0]?.title).toMatch(/Claude models only/);
  });
  it.each(["http://localhost:4100/v1", "https://localhost/v1", "https://192.168.1.4/v1", "https://10.0.0.1/v1", "https://dock.local/v1", "https://dock/v1", "https://[::1]/v1", "http://dock.example.com/v1"])("endpoint: %s is not reachable for a vendor-hosted editor", (baseUrl) => {
    expect(find("grok-build-desktop", { ...base, endpoints: [{ format: "chat_completions", baseUrl }] }, "endpoint")[0]?.level).toBe("blocked");
  });
  it("auth: warns when the key goes into a settings screen", () => expect(find("cline", base, "auth")[0]?.level).toBe("warning"));
  it("model name: blocks forbidden characters, mentions prefixes", () => {
    expect(find("opencode", { ...base, model: { ...model, id: "openai/a#b" } }, "model_name")[0]?.level).toBe("blocked");
    expect(find("crewai", base, "model_name")[0]?.level).toBe("info");
  });
  it("streaming and tools: unsupported blocks, unknown only warns", () => {
    expect(find("opencode", caps({ streaming: "unsupported" }), "streaming")[0]?.level).toBe("blocked");
    expect(find("opencode", caps({ streaming: "unknown" }), "streaming")[0]?.level).toBe("warning");
    expect(find("opencode", caps({ tools: "unsupported" }), "tools")[0]?.level).toBe("blocked");
    expect(find("opencode", caps({ tools: "unknown" }), "tools")[0]?.level).toBe("warning");
    expect(find("zed", caps({ tools: "unsupported" }), "tools")[0]?.level).toBe("warning");
  });
  it("nothing unknown ever blocks", () => {
    const nothing: HarnessInput = { ...base, model: { ...model, capabilities: {} } };
    for (const a of configurable) if (!["claude-code", "grok-build-desktop"].includes(a.manifest.id)) expect(checkCompatibility(a, nothing).ok, a.manifest.id).toBe(true);
  });
  it("structured output, reasoning, context, lifecycle and evidence", () => {
    expect(find("langchain", caps({ structured_output: "unsupported" }), "structured_output")[0]?.level).toBe("warning");
    expect(find("opencode", { ...base, reasoningCache: false }, "reasoning")[0]?.level).toBe("warning");
    expect(find("opencode", { ...base, model: { ...model, contextWindow: 8000 } }, "context")[0]?.level).toBe("warning");
    expect(find("aider", base, "lifecycle")[0]?.level).toBe("warning");
    expect(find("continue", base, "lifecycle")[0]?.level).toBe("warning");
    expect(find("opencode", { ...base, model: { ...model, lifecycle: "delisted" } }, "lifecycle")[0]?.level).toBe("blocked");
    expect(find("opencode", base, "evidence")).toHaveLength(1);
  });
  it("tells public names that start like a private IPv6 address apart from real ones", () => {
    const at = (host: string) => find("grok-build-desktop", { ...base, endpoints: [{ format: "chat_completions", baseUrl: `https://${host}/v1` }] }, "endpoint").filter((i) => i.level === "blocked");
    for (const host of ["fdn.example.com", "fc-models.example.com", "fe80.example.com"]) expect(at(host), host).toEqual([]);
    for (const host of ["[fd12::1]", "[fe80::1]", "10.0.0.1", "nas.local"]) expect(at(host), host).toHaveLength(1);
  });
  it("says when the gateway translates, which includes OpenAI", () => {
    expect(find("opencode", base, "format")[0]?.title).toBe("Requests are translated");
    expect(find("codex", base, "format")).toEqual([]);
  });
  it("the Vercel AI SDK file is a module, because it uses top-level await", () => {
    const { setup } = generateSetup(h("vercel-ai-sdk"), base);
    expect(setup!.files[0]!.path).toBe("routedock.mts");
    expect(JSON.stringify(setup)).toContain("npx tsx routedock.mts");
  });
  it("discontinued and unsupported tools never get a configuration", () => {
    for (const id of ["roo-code", "devin-desktop"]) expect(generateSetup(h(id), base)).toMatchObject({ setup: null, compatibility: { ok: false } });
  });
});

describe("quoting", () => {
  const nasty = "a b'c$(id)`id`;|&\n\"";
  it("survives a real shell", () => {
    expect(execFileSync("/bin/sh", ["-c", `printf %s ${shellQuote(nasty)}`]).toString()).toBe(nasty);
  });
  it("doubles quotes for PowerShell", () => expect(powershellQuote("it's")).toBe("'it''s'"));
});

describe("manifests", () => {
  it("have unique ids, dated documentation and an honest test status", () => {
    expect(new Set(HARNESSES.map((a) => a.manifest.id)).size).toBe(HARNESSES.length);
    for (const { manifest: m } of HARNESSES) {
      expect(m.docs.length).toBeGreaterThan(0);
      for (const d of m.docs) expect(d.url).toMatch(/^https:\/\//);
      expect(Array.isArray(m.testedVersions)).toBe(true);
    }
  });
});
