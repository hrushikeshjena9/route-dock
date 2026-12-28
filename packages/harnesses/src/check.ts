import type { ApiFormat, CompatibilityIssue, CompatibilityResult } from "@routedock/contracts";
import type { HarnessAdapter, HarnessInput, ReadyInput } from "./types";

const FORMAT_NAMES: Record<ApiFormat, string> = { chat_completions: "Chat Completions", responses: "OpenAI Responses", messages: "Anthropic Messages" };
export const formatName = (f: ApiFormat) => FORMAT_NAMES[f];
const NATIVE: Partial<Record<string, ApiFormat[]>> = { openai: ["responses"], anthropic: ["messages"], gemini: [], ollama: [] };

function isPublicHttps(url: string): boolean {
  const u = new URL(url);
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const local = h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".") && !h.includes(":")
    || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h) || h === "::1" || (h.includes(":") && /^f[cd]|^fe80/.test(h));
  return u.protocol === "https:" && !local;
}

/** Runs every check in section 4.4 of docs/HARNESS_ADAPTERS.md. Unknown is a warning here. Only an adapter's own check may block on it. */
export function checkCompatibility(adapter: HarnessAdapter, input: HarnessInput): CompatibilityResult {
  const { manifest: h } = adapter;
  const m = input.model;
  const issues: CompatibilityIssue[] = [];
  const add = (level: CompatibilityIssue["level"], check: CompatibilityIssue["check"], title: string, detail: string) => issues.push({ level, check, title, detail });

  if (h.lifecycle === "discontinued") add("blocked", "lifecycle", `${h.name} has been discontinued`, h.statusNote ?? "It is no longer available.");
  else if (h.support === "unsupported") add("blocked", "endpoint", `${h.name} cannot use a custom endpoint`, h.statusNote ?? "Its documentation describes no way to set one.");
  else if (h.lifecycle === "legacy") add("warning", "lifecycle", `${h.name} is no longer maintained`, h.statusNote ?? "Problems will not be fixed.");
  else if (h.lifecycle === "low_activity") add("warning", "lifecycle", `${h.name} has had little recent activity`, h.statusNote ?? "New problems may not be fixed soon.");

  const endpoint = h.apiFormats.map((f) => input.endpoints.find((e) => e.format === f)).find((e) => e !== undefined) ?? null;
  if (h.support !== "unsupported" && h.lifecycle !== "discontinued") {
    if (!endpoint) {
      const needs = h.apiFormats.map(formatName).join(" or ");
      const offers = input.endpoints.map((e) => formatName(e.format)).join(", ") || "no API";
      add("blocked", "format", `${h.name} needs the ${needs} format`, `For ${m.name}, this connection offers ${offers}. Choose a different model or connection.`);
    } else {
      const native = NATIVE[m.providerId] ?? ["chat_completions"];
      if (input.mode === "gateway" && !native.includes(endpoint.format)) {
        add("info", "format", "Requests are translated", `${h.name} sends ${formatName(endpoint.format)}. RouteDock translates it to ${m.providerName}'s own format.`);
      }
      if (h.endpoint.reachableFrom === "public_https" && !isPublicHttps(endpoint.baseUrl)) {
        add("blocked", "endpoint", "A public HTTPS address is needed", `${h.name} sends requests through its vendor's servers, which cannot reach ${new URL(endpoint.baseUrl).origin}.`);
      }
    }
    if (h.apiKey.method === "ui") add("warning", "auth", "The key is entered in a settings screen", h.apiKey.notes);
    const bad = h.modelId.forbidden?.filter((c) => m.id.includes(c)) ?? [];
    if (bad.length) add("blocked", "model_name", "The model name cannot be used", `${h.name} does not accept "${bad.join("\" or \"")}" in a model name.`);
    if (h.modelId.prefix) add("info", "model_name", `The model is written as ${h.modelId.prefix}${m.id}`, `${h.name} needs the "${h.modelId.prefix}" prefix and removes it before sending the request.`);

    const s = m.capabilities;
    if (h.requires.streaming) {
      if (s.streaming === "unsupported") add("blocked", "streaming", "Streaming is needed", `${h.name} needs streamed answers, and ${m.name} does not support them.`);
      else if (s.streaming !== "supported") add("warning", "streaming", "Streaming support is not confirmed", `${h.name} needs streamed answers. No source says whether ${m.name} supports them.`);
    }
    if (s.tools !== "supported") {
      const need = h.requires.tools === "required";
      if (s.tools === "unsupported") {
        add(need ? "blocked" : "warning", "tools", "The model cannot call tools", need ? `${h.name} depends on tool calling, and ${m.name} does not support it.` : `Features of ${h.name} that use tools will not work with ${m.name}.`);
      } else add("warning", "tools", "Tool calling is not confirmed", `No source says whether ${m.name} can call tools.${need ? ` ${h.name} depends on it.` : ""}`);
    }
    if (h.kind === "framework" && s.structured_output !== "supported") {
      add("warning", "structured_output", s.structured_output === "unsupported" ? "Structured output is not supported" : "Structured output is not confirmed", `Features of ${h.name} that need JSON in a fixed shape may fail with ${m.name}.`);
    }
    if (s.reasoning === "supported" && endpoint?.format === "chat_completions" && input.mode === "gateway") {
      if (!input.reasoningCache) add("warning", "reasoning", "The reasoning cache is off", `${m.name} needs its reasoning data returned between tool calls. Most tools drop it, so work with several steps may be less accurate or fail.`);
      else add("info", "reasoning", "Reasoning data is kept for 24 hours", `${m.name} needs its reasoning data returned between tool calls. RouteDock keeps it encrypted, because most tools drop it.`);
    }
    if (m.contextWindow === null) add("warning", "context", "The context window is unknown", `No source states it for ${m.name}. ${h.name} may assume a value that is too large.`);
    else if (h.kind === "coding" && m.contextWindow < 32_000) add("warning", "context", "The context window is small", `${m.contextWindow.toLocaleString("en")} tokens fill up quickly in a coding tool.`);
    if (m.lifecycle === "deprecated") add("warning", "lifecycle", "The provider is retiring this model", `${m.providerName} has marked ${m.name} as deprecated.`);
    if (m.lifecycle === "retired" || m.lifecycle === "delisted") add("blocked", "lifecycle", "The model is no longer offered", `${m.providerName} has removed ${m.name}.`);
    issues.push(...(adapter.check?.(input) ?? []));
    if (!h.testedVersions.length) add("warning", "evidence", "Not yet tested with a real installation", `This setup follows ${h.name}'s documentation, but nobody has confirmed it with a specific version. Use the harness check after setup.`);
  }
  const order = { blocked: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level]);
  return { ok: !issues.some((i) => i.level === "blocked"), format: endpoint?.format ?? null, issues };
}

export function prepare(input: HarnessInput, format: ApiFormat): ReadyInput {
  const baseUrl = input.endpoints.find((e) => e.format === format)?.baseUrl as string;
  const direct = input.mode === "direct";
  return {
    ...input, format, baseUrl,
    keyVariable: direct ? (input.providerKeyVariable ?? "OLLAMA_API_KEY") : "ROUTEDOCK_API_KEY",
    connectionId: direct ? `${input.model.providerId}-direct` : "routedock",
    connectionName: direct ? input.model.providerName : "RouteDock",
  };
}
