/**
 * Test servers for each wire format. They are strict on purpose: they refuse what the real
 * provider documents that it refuses, so a gateway mistake fails a test and not a user.
 *
 * Directives inside the last user message change the behaviour:
 *   [[tool]] two tool calls, one after the other   [[parallel]] two calls at once
 *   [[cut]] stop midway    [[slow]] pause between events    [[status:N]] answer with HTTP N
 *   [[midfail]] send an error event after some text
 */
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
export interface Recorded { provider: string; path: string; headers: Record<string, string>; body: Json }
export interface MockServer {
  url: string;
  /** Base address for each provider, in the form the gateway expects. */
  bases: Record<"openai" | "anthropic" | "gemini" | "deepseek" | "groq" | "ollama", string>;
  requests: Recorded[];
  aborted: number;
  close(): Promise<void>;
}
export const GOOD_KEY = "test-key-1234567890";

class Refuse extends Error { constructor(readonly status: number, message: string, readonly headers: Record<string, string> = {}) { super(message); } }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const TEXT = "Héllo 🌍 from the mock.";
type Plan = { kind: "text"; text: string; reasoning: boolean } | { kind: "tools"; calls: { name: string; args: Json }[] };

/** Decides the answer from the conversation, the same way for every provider. */
function plan(userText: string, toolResults: number): Plan {
  if (userText.includes("[[tool]]")) {
    if (toolResults === 0) return { kind: "tools", calls: [{ name: "get_weather", args: { city: "Zürich" } }] };
    if (toolResults === 1) return { kind: "tools", calls: [{ name: "get_time", args: { city: "Zürich" } }] };
    return { kind: "text", text: `Finished after ${toolResults} tool results.`, reasoning: true };
  }
  if (userText.includes("[[parallel]]") && toolResults === 0) {
    return { kind: "tools", calls: [{ name: "get_weather", args: { city: "Oslo" } }, { name: "get_time", args: { city: "Oslo" } }] };
  }
  return { kind: "text", text: TEXT, reasoning: userText.includes("[[think]]") };
}

/** Writes in 11-byte pieces, which cuts lines and multi-byte characters apart. */
async function send(res: ServerResponse, text: string) {
  const buf = Buffer.from(text);
  for (let i = 0; i < buf.length; i += 11) {
    if (res.destroyed) return;
    if (!res.write(buf.subarray(i, i + 11))) await new Promise((r) => { res.once("drain", r); res.once("close", r); });
  }
}
const sse = (data: unknown, event?: string) => `${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`;
async function stream(res: ServerResponse, type: string, events: string[], userText: string, failure: string) {
  res.writeHead(200, { "content-type": type, "x-request-id": "up_123" });
  const half = Math.max(2, Math.floor(events.length / 2));
  for (const [i, e] of events.entries()) {
    if (res.destroyed) return;
    if (userText.includes("[[cut]]") && i === half) { res.end(); return; }
    if (userText.includes("[[midfail]]") && i === half) { await send(res, failure); res.end(); return; }
    if (userText.includes("[[slow]]")) await sleep(120);
    await send(res, e);
  }
  res.end();
}

let counter = 0;
const issued = new Map<string, string>(); // tool call id to the state that must come back
const contentText = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.map((p: Json) => p.text ?? "").join("") : "";

function openai(body: Json): { events: string[]; user: string; failure: string } {
  if (body.store !== false) throw new Refuse(400, "The mock expects store: false");
  for (const k of ["messages", "max_tokens", "n", "stop", "seed"]) if (k in body) throw new Refuse(400, `Unknown parameter: '${k}'.`);
  for (const t of body.tools ?? []) if (!t.name || t.function) throw new Refuse(400, "Tools must be flat in the Responses API");
  const input: Json[] = body.input;
  const seen = new Set<string>();
  for (const [i, item] of input.entries()) {
    if (item.type !== "function_call") continue;
    seen.add(item.call_id);
    const state = issued.get(item.call_id);
    if (!state) continue;
    const before = input.slice(0, i).findLast((x) => x.type === "reasoning" || x.type === "function_call_output" || x.role === "user");
    if (before?.type !== "reasoning" || before.encrypted_content !== state) throw new Refuse(400, `Item 'fc' of type 'function_call' was provided without its required 'reasoning' item: encrypted_content missing.`);
    const commentary = input[i - 1];
    if (commentary?.role === "assistant" && commentary.phase !== "commentary") throw new Refuse(400, "The phase value was lost");
  }
  const outputs = input.filter((x) => x.type === "function_call_output");
  for (const o of outputs) if (!seen.has(o.call_id)) throw new Refuse(400, "No tool call found for function call output");
  const user = contentText(input.findLast((x) => x.role === "user")?.content);
  const p = plan(user, outputs.length);
  const id = ++counter;
  const events: string[] = [sse({ type: "response.created", response: { id: `resp_${id}`, model: body.model, status: "in_progress" } })];
  const enc = `enc_openai_${id}`;
  const rs = { type: "reasoning", id: `rs_${id}`, summary: [], encrypted_content: enc };
  let index = 0;
  if (p.kind === "tools" || p.reasoning) {
    events.push(sse({ type: "response.output_item.added", output_index: index, item: { type: "reasoning", id: `rs_${id}`, summary: [] } }));
    events.push(sse({ type: "response.reasoning_summary_text.delta", output_index: index, delta: "Thinking…" }));
    events.push(sse({ type: "response.output_item.done", output_index: index++, item: { ...rs, status: "completed" } }));
  }
  const text = (t: string, phase: string) => {
    events.push(sse({ type: "response.output_item.added", output_index: index, item: { type: "message", role: "assistant", content: [] } }));
    for (const piece of t.match(/.{1,6}/gsu) ?? []) events.push(sse({ type: "response.output_text.delta", output_index: index, delta: piece }));
    events.push(sse({ type: "response.output_item.done", output_index: index++, item: { type: "message", role: "assistant", phase, content: [{ type: "output_text", text: t }] } }));
  };
  if (p.kind === "text") text(p.text, "final_answer");
  else {
    text("Let me check.", "commentary");
    for (const c of p.calls) {
      const call = `call_oa_${id}_${index}`;
      issued.set(call, enc);
      const args = JSON.stringify(c.args);
      events.push(sse({ type: "response.output_item.added", output_index: index, item: { type: "function_call", call_id: call, name: c.name, arguments: "" } }));
      events.push(sse({ type: "response.function_call_arguments.delta", output_index: index, delta: args.slice(0, 5) }));
      events.push(sse({ type: "response.function_call_arguments.delta", output_index: index, delta: args.slice(5) }));
      events.push(sse({ type: "response.output_item.done", output_index: index++, item: { type: "function_call", call_id: call, name: c.name, arguments: args } }));
    }
  }
  events.push(sse({ type: "response.completed", response: { status: "completed", usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40, cache_write_tokens: 0 }, output_tokens_details: { reasoning_tokens: 5 } } } }));
  return { events, user, failure: sse({ type: "response.failed", response: { error: { message: "Mock failure" } } }) };
}

const signatures = new Map<string, string>(); // signature to the exact conversation it belongs to
function anthropic(body: Json): { events: string[]; user: string; failure: string } {
  if (!body.max_tokens) throw new Refuse(400, "max_tokens: Field required");
  for (const k of ["temperature", "top_p", "top_k"]) if (k in body) throw new Refuse(400, `${k}: Extra inputs are not permitted`);
  if (["any", "tool"].includes(body.tool_choice?.type)) throw new Refuse(400, "tool_choice: forced tool use is not supported by this model");
  const messages: Json[] = body.messages;
  const prefix = (n: number) => JSON.stringify([body.system ?? null, body.tools ?? null, messages.slice(0, n)]);
  for (const [i, m] of messages.entries()) {
    if (i && m.role === "user" && messages[i - 1]?.role === "user") throw new Refuse(400, "messages: roles must alternate");
    for (const b of m.content as Json[]) {
      if (b.type === "text" && !b.text) throw new Refuse(400, "messages: text content blocks must be non-empty");
      if (b.type === "thinking") {
        const bound = signatures.get(b.signature);
        if (!bound) throw new Refuse(400, "messages: Invalid `signature` in `thinking` block");
        if (bound !== prefix(i)) throw new Refuse(400, "messages: the conversation before a `thinking` block has changed");
      }
    }
    if (m.role === "assistant") {
      const calls = (m.content as Json[]).filter((b) => b.type === "tool_use").map((b) => b.id);
      const results = ((messages[i + 1]?.content ?? []) as Json[]).filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
      if (calls.some((c) => !results.includes(c))) throw new Refuse(400, "messages: `tool_use` ids were found without `tool_result` blocks immediately after");
    }
  }
  const results = messages.flatMap((m) => m.content as Json[]).filter((b) => b.type === "tool_result").length;
  const user = messages.filter((m) => m.role === "user").flatMap((m) => m.content as Json[]).filter((b) => b.type === "text").map((b) => b.text).at(-1) ?? "";
  const p = plan(user, results);
  const id = ++counter;
  const signature = `sig_${id}`;
  signatures.set(signature, prefix(messages.length));
  const events: string[] = [];
  const ev = (type: string, rest: Json) => events.push(sse({ type, ...rest }, type));
  ev("message_start", { message: { id: `msg_${id}`, model: body.model, role: "assistant", content: [], usage: { input_tokens: 60, cache_read_input_tokens: 40, cache_creation_input_tokens: 0, output_tokens: 1 } } });
  ev("ping", {});
  let index = 0;
  if (p.kind === "tools" || p.reasoning) {
    ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
    ev("content_block_delta", { index, delta: { type: "thinking_delta", thinking: "Hmm, " } });
    ev("content_block_delta", { index, delta: { type: "thinking_delta", thinking: "tools." } });
    ev("content_block_delta", { index, delta: { type: "signature_delta", signature } });
    ev("content_block_stop", { index: index++ });
  }
  const text = (t: string) => {
    ev("content_block_start", { index, content_block: { type: "text", text: "" } });
    for (const piece of t.match(/.{1,6}/gsu) ?? []) ev("content_block_delta", { index, delta: { type: "text_delta", text: piece } });
    ev("content_block_stop", { index: index++ });
  };
  ev("some_future_event", { hello: true });
  if (p.kind === "text") text(p.text);
  else {
    text("Let me check.");
    for (const c of p.calls) {
      ev("content_block_start", { index, content_block: { type: "tool_use", id: `toolu_${id}_${index}`, name: c.name, input: {} } });
      const args = JSON.stringify(c.args);
      ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: args.slice(0, 5) } });
      ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: args.slice(5) } });
      ev("content_block_stop", { index: index++ });
    }
  }
  ev("message_delta", { delta: { stop_reason: p.kind === "text" ? "end_turn" : "tool_use" }, usage: { output_tokens: 20 } });
  ev("message_stop", {});
  return { events, user, failure: sse({ type: "error", error: { type: "overloaded_error", message: "Mock failure" } }, "error") };
}

function gemini(body: Json, model: string): { events: string[]; user: string; failure: string } {
  const contents: Json[] = body.contents;
  const lastUser = contents.findLastIndex((c) => c.role === "user" && c.parts.some((p: Json) => typeof p.text === "string"));
  for (const [i, c] of contents.entries()) {
    if (i && contents[i - 1]?.role === c.role) throw new Refuse(400, "Turns must alternate");
    if (c.role !== "model") continue;
    const calls = c.parts.filter((p: Json) => p.functionCall);
    const replies = (contents[i + 1]?.parts ?? []).filter((p: Json) => p.functionResponse);
    if (calls.length !== replies.length) throw new Refuse(400, "The number of function response parts must equal the number of function call parts");
    if (i > lastUser && calls.length) {
      const sig = calls[0].thoughtSignature;
      const want = issued.get(calls[0].functionCall.id);
      if (!sig) throw new Refuse(400, "Function call is missing a thought_signature in functionCall parts.");
      if (sig !== "skip_thought_signature_validator" && want && sig !== want) throw new Refuse(400, "Thought signature is not valid");
    }
  }
  const results = contents.flatMap((c) => c.parts).filter((p: Json) => p.functionResponse).length;
  const user = contentText(contents[lastUser]?.parts);
  const p = plan(user, results);
  const id = ++counter;
  const chunk = (parts: Json[], extra: Json = {}, top: Json = {}) => sse({ candidates: [{ content: { role: "model", parts }, index: 0, ...extra }], modelVersion: model, ...top });
  const events: string[] = [];
  if ((p.kind === "tools" || p.reasoning) && body.generationConfig?.thinkingConfig?.includeThoughts) events.push(chunk([{ text: "Considering.", thought: true }]));
  if (p.kind === "text") {
    for (const piece of p.text.match(/.{1,6}/gsu) ?? []) events.push(chunk([{ text: piece }]));
    if (p.reasoning) events.push(chunk([{ text: "", thoughtSignature: `gsig_final_${id}` }]));
  } else {
    events.push(chunk(p.calls.map((c, i) => {
      const call = `gem_${id}_${i}`;
      if (i === 0) issued.set(call, `gsig_${id}`);
      return { functionCall: { id: call, name: c.name, args: c.args }, ...(i === 0 ? { thoughtSignature: `gsig_${id}` } : {}) };
    })));
  }
  events.push(chunk([], { finishReason: "STOP" }, { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 15, thoughtsTokenCount: 5, cachedContentTokenCount: 40 } }));
  return { events, user, failure: sse({ error: { code: 503, message: "Mock failure" } }) };
}

function chat(provider: "deepseek" | "groq", body: Json): { events: string[]; user: string; failure: string } {
  const messages: Json[] = body.messages;
  if (provider === "groq") {
    for (const k of ["logprobs", "logit_bias", "top_logprobs"]) if (k in body) throw new Refuse(400, `property '${k}' is unsupported`);
    if (messages.some((m) => "name" in m)) throw new Refuse(400, "property 'name' is unsupported");
  }
  if (messages.some((m) => m.role === "developer")) throw new Refuse(400, "unknown role: developer");
  const thinking = provider === "deepseek" && body.thinking?.type !== "disabled";
  if (thinking && body.tools?.length) {
    for (const m of messages) {
      if (m.role !== "assistant") continue;
      if (!m.reasoning_content) throw new Refuse(400, "The reasoning_content in the thinking mode must be passed back to the API.");
      for (const c of m.tool_calls ?? []) if (issued.has(c.id) && issued.get(c.id) !== m.reasoning_content) throw new Refuse(400, "The reasoning_content was changed");
    }
  }
  const results = messages.filter((m) => m.role === "tool").length;
  const user = contentText(messages.findLast((m) => m.role === "user")?.content);
  const p = plan(user, results);
  const id = ++counter;
  const chunk = (delta: Json, finish: string | null = null, extra: Json = {}) => sse({ id: `c_${id}`, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra });
  const events: string[] = [": connected\n\n", chunk({ role: "assistant", content: "" })];
  const reasoning = `Reasoning ${id}.`;
  const show = provider === "deepseek" ? thinking : body.reasoning_format === "parsed" && (p.kind === "tools" || p.reasoning);
  if (show) events.push(chunk({ [provider === "deepseek" ? "reasoning_content" : "reasoning"]: reasoning }));
  if (p.kind === "text") for (const piece of p.text.match(/.{1,6}/gsu) ?? []) events.push(chunk({ content: piece }));
  else {
    for (const [i, c] of p.calls.entries()) {
      const call = `call_${provider}_${id}_${i}`;
      if (thinking) issued.set(call, reasoning);
      const args = JSON.stringify(c.args);
      events.push(chunk({ tool_calls: [{ index: i, id: call, type: "function", function: { name: c.name, arguments: "" } }] }));
      events.push(chunk({ tool_calls: [{ index: i, function: { arguments: args.slice(0, 5) } }] }));
      events.push(chunk({ tool_calls: [{ index: i, function: { arguments: args.slice(5) } }] }));
    }
  }
  events.push(chunk({}, p.kind === "text" ? "stop" : "tool_calls"));
  if (body.stream_options?.include_usage) events.push(sse({ id: `c_${id}`, model: body.model, choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 }, completion_tokens_details: { reasoning_tokens: 5 } } }));
  events.push("data: [DONE]\n\n");
  return { events, user, failure: sse({ error: { message: "Mock failure" } }) };
}

function ollama(body: Json): { events: string[]; user: string; failure: string } {
  if ("tool_choice" in body) throw new Refuse(400, "unknown field tool_choice");
  for (const m of body.messages as Json[]) {
    for (const c of m.tool_calls ?? []) if (typeof c.function.arguments !== "object") throw new Refuse(400, "json: cannot unmarshal string into Go struct field arguments");
    if (typeof m.content !== "string") throw new Refuse(400, "json: cannot unmarshal array into Go struct field content");
  }
  const results = (body.messages as Json[]).filter((m) => m.role === "tool").length;
  const user = contentText((body.messages as Json[]).findLast((m) => m.role === "user")?.content);
  const p = plan(user, results);
  const line = (message: Json, extra: Json = {}) => `${JSON.stringify({ model: body.model, message: { role: "assistant", content: "", ...message }, done: false, ...extra })}\n`;
  const events: string[] = [];
  if (body.think) events.push(line({ thinking: "Pondering." }));
  if (p.kind === "text") for (const piece of p.text.match(/.{1,6}/gsu) ?? []) events.push(line({ content: piece }));
  else events.push(line({ tool_calls: p.calls.map((c) => ({ function: { name: c.name, arguments: c.args } })) }));
  events.push(line({}, { done: true, done_reason: "stop", prompt_eval_count: 100, eval_count: 20 }));
  return { events, user, failure: `${JSON.stringify({ error: "Mock failure" })}\n` };
}

const list = (data: Json[]) => ({ object: "list", data });
const CATALOGS: Record<string, unknown> = {
  "/openai/models": { ...list([{ id: "mock-gpt", object: "model", created: 1_790_000_000, owned_by: "openai", shutdown_date: null }, { id: "ft:mock-gpt:acme::1", object: "model", created: 1_790_000_000, owned_by: "acme" }]), has_more: false },
  "/anthropic/v1/models": { data: [{ type: "model", id: "claude-mock", display_name: "Claude Mock", created_at: "2026-10-01T00:00:00Z", lifecycle: "active", retires_at: null, max_input_tokens: 200_000, max_tokens: 64_000, capabilities: { effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: null, max: { supported: false } }, image_input: { supported: true }, structured_outputs: { supported: true }, thinking: { supported: true, types: {} } } }], has_more: false, last_id: "claude-mock" },
  "/gemini/models": { models: [{ name: "models/gemini-mock", displayName: "Gemini Mock", inputTokenLimit: 1_000_000, outputTokenLimit: 65_536, thinking: true }] },
  "/deepseek/models": list([{ id: "deepseek-mock", object: "model", owned_by: "deepseek", name: "DeepSeek Mock", context_window: 1_000_000, max_output_tokens: 384_000, input_modalities: ["text"], output_modalities: ["text"], effort: { supported_levels: ["low", "high", "max"] } }]),
  "/groq/models": list([{ id: "vendor/groq-mock", object: "model", created: 1_790_000_000, active: true, context_window: 131_072, max_completion_tokens: 32_768 }]),
  "/ollama/api/tags": { models: [{ name: "local-mock:latest", model: "local-mock:latest" }] },
};

function read(req: IncomingMessage): Promise<Json> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c)).on("error", reject).on("end", () => {
      const s = Buffer.concat(parts).toString();
      resolve(s ? (JSON.parse(s) as Json) : {});
    });
  });
}
function authorise(provider: string, req: IncomingMessage) {
  if (provider === "ollama") return;
  const key = provider === "gemini" ? req.headers["x-goog-api-key"] : req.headers.authorization?.replace(/^Bearer /, "");
  if (key !== GOOD_KEY) throw new Refuse(provider === "gemini" ? 400 : 401, provider === "gemini" ? "API key not valid. Please pass a valid API key." : `Incorrect API key provided: ${String(key)}`);
}

export async function startMockProviders(port = 0): Promise<MockServer> {
  const requests: Recorded[] = [];
  const state = { aborted: 0 };
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://mock");
      const provider = url.pathname.split("/")[1] ?? "";
      res.on("close", () => { if (!res.writableFinished) state.aborted++; });
      try {
        const body = req.method === "POST" ? await read(req) : {};
        requests.push({ provider, path: url.pathname + url.search, headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])), body });
        authorise(provider, req);
        const catalog = CATALOGS[url.pathname];
        const reply = (data: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
        if (req.method === "GET" && catalog) return reply(catalog);
        if (url.pathname === "/ollama/api/show") return reply({ capabilities: ["completion", "tools"], serving_context_length: 16_384, model_info: { "general.architecture": "mock", "mock.context_length": 131_072 } });
        if (url.pathname === "/anthropic/v1/messages/count_tokens") return reply({ input_tokens: 42 });
        const gem = /^\/gemini\/models\/(.+):streamGenerateContent$/.exec(url.pathname);
        const text = JSON.stringify(body);
        const wanted = /\[\[status:(\d+)\]\]/.exec(text)?.[1];
        if (wanted) throw new Refuse(Number(wanted), `Mock error for key ${String(req.headers["x-goog-api-key"] ?? req.headers.authorization ?? "(none)").replace(/^Bearer /, "")}`, wanted === "429" ? { "retry-after": "7" } : {});
        if (body.stream === false && url.pathname === "/anthropic/v1/messages") return reply({ id: "msg_plain", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: TEXT }], stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 20 } });
        const out = url.pathname === "/openai/responses" ? openai(body)
          : url.pathname === "/anthropic/v1/messages" ? anthropic(body)
            : gem ? gemini(body, decodeURIComponent(gem[1] ?? ""))
              : url.pathname === "/deepseek/chat/completions" ? chat("deepseek", body)
                : url.pathname === "/groq/chat/completions" ? chat("groq", body)
                  : url.pathname === "/ollama/api/chat" ? ollama(body) : null;
        if (!out) throw new Refuse(404, `No mock for ${req.method} ${url.pathname}`);
        await stream(res, provider === "ollama" ? "application/x-ndjson" : "text/event-stream", out.events, out.user, out.failure);
      } catch (e) {
        if (res.headersSent) { res.destroy(); return; }
        const status = e instanceof Refuse ? e.status : 500;
        const message = (e as Error).message;
        res.writeHead(status, { "content-type": "application/json", ...(e instanceof Refuse ? e.headers : {}) });
        res.end(JSON.stringify(provider === "ollama" ? { error: message } : provider === "anthropic" ? { type: "error", error: { type: status === 401 ? "authentication_error" : "invalid_request_error", message } } : { error: { message, type: "error", code: null } }));
      }
    })();
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url, requests,
    get aborted() { return state.aborted; },
    bases: { openai: `${url}/openai`, anthropic: `${url}/anthropic`, gemini: `${url}/gemini`, deepseek: `${url}/deepseek`, groq: `${url}/groq`, ollama: `${url}/ollama` },
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
