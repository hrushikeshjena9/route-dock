# Provider adapters

Status: describes version 0.1. Provider behaviour was checked against official documentation on 2026-12-26, and the adapters are tested against mock servers written from it. **They have not been tested with paid accounts.** Items marked **[confirm]** are not settled by the documentation and are the first to test against the live API.

## 1. Two jobs, two interfaces

A provider can appear in the catalog before the gateway can send requests to it, so discovery and inference are separate.

```ts
interface CatalogAdapter {
  readonly providerId: string;
  readonly auth: "none" | "optional" | "required";
  /** How far its data can be trusted, and where it comes from. */
  readonly tier: SourceTier;
  readonly sourceUrl: string;
  listModels(ctx: CatalogContext): Promise<CatalogResult>;
  /** Cheap call that needs a valid key and spends no tokens. */
  testCredential(ctx: CatalogContext): Promise<void>;
}

interface InferenceAdapter {
  readonly providerId: string;
  /** Whether saved state may be reused by another model of the same provider. */
  readonly stateScope: "model" | "provider";
  authHeaders(credential: string | null): Record<string, string>;
  /** Pure function: no I/O, so it can be tested with fixtures. */
  buildRequest(req: CanonicalRequest, model: ModelFacts): BuiltRequest;
  /** Turns provider stream events into canonical events. */
  parseStream(body: AsyncIterable<Uint8Array>): AsyncGenerator<CanonicalEvent>;
  mapError(res: UpstreamFailure): GatewayError;
  /** True when the provider refused saved state. The gateway then tries once more without it. */
  rejectedState?(res: UpstreamFailure): boolean;
}
```

`buildRequest` also returns `droppedParams` and `warnings`. An adapter may not discard anything silently.

Adding a provider means adding its adapters and one registry entry. Providers with a standard Chat Completions API share `OpenAIChatAdapter` and declare their differences as data.

## 2. Scope for v1

| Provider | Catalog | Gateway | Upstream API used |
|---|---|---|---|
| OpenAI | Yes | Yes | Responses |
| Anthropic | Yes | Yes | Messages |
| Google Gemini | Yes | Yes | `generateContent` |
| DeepSeek | Yes | Yes | Chat Completions |
| Groq | Yes | Yes | Chat Completions |
| Ollama | Yes | Yes | Native `/api/chat` |
| OpenRouter | Yes | 1.1, first | Chat Completions |
| Mistral, Together AI, Fireworks AI, Cerebras | Yes | 1.1 | Chat Completions |
| xAI | Yes | 1.1 | Responses |

The brief lists twelve providers for the marketplace and six for the gateway, and this table follows it. Until 1.1, a user can still save a key for the other six, sync their catalogs, and generate **direct** configuration for harnesses that speak the provider's own format. The interface says "Gateway support planned" and does not offer them in the playground.

## 3. Canonical format

Chat Completions is what clients speak, but it is too narrow to be the internal format. It has no place for ordered reasoning blocks or signatures. The gateway therefore converts every request to a canonical form: an ordered list of turns, each made of typed parts.

`text`, `image`, `audio`, `file`, `tool_call`, `tool_result`, `reasoning`, `refusal`

A `reasoning` part has optional readable text and an opaque `providerState`. Only the adapter that created the state may read it.

Stream events: `start`, `text_delta`, `reasoning_delta`, `tool_call_start`, `tool_call_delta`, `provider_state`, `usage`, `finish`, `error`.

All upstream calls are streamed, including when the client asked for a single response. The gateway collects the result. This avoids idle timeouts on long answers and leaves one code path to test.

### 3.1 Pass-through routes

The canonical format is used only for `/v1/chat/completions`. `/v1/messages` (Anthropic) and `/v1/responses` (OpenAI) forward the request to a provider that already speaks that format, so nothing is translated and no reasoning state needs to be stored. The provider contributes a small `PassthroughAdapter`: the upstream address, how to set the credential, and how to read usage from the stream. See [API_REFERENCE.md](API_REFERENCE.md), section 1.

On `/v1/responses`, the client's own `store` value is forwarded, because changing it could break the client. The connection page explains what it means.

## 4. The main problem: reasoning state across tool calls

Coding harnesses work in loops: the model calls a tool, the harness runs it, and the harness sends the whole conversation back. Four of the six providers need more than the visible messages to continue properly.

| Provider | What must be returned | If it is missing |
|---|---|---|
| OpenAI | `reasoning` items with `encrypted_content` | The model loses its earlier reasoning |
| Anthropic | `thinking` blocks, unchanged, with an unchanged prefix | Lost reasoning, or a 400 if blocks are altered |
| Gemini 3 and 4 | `thoughtSignature` on function calls in the current turn | 400 |
| DeepSeek | `reasoning_content` on all earlier turns, whenever `tools` is present | 400 |

A typical Chat Completions client keeps `content` and `tool_calls` and drops fields it does not recognise. A gateway that ignores this appears to work for plain chat and then fails on the second step of a coding task.

**Design:**

1. The response carries the state in an extension field, `message.routedock.provider_state`. Clients that send it back need nothing else.
2. The gateway also stores the state, encrypted, under `(apiKeyId, toolCallId)`. Tool call IDs always come back, because the protocol requires them.
3. On the next request the adapter takes state from the message first, then from the cache.
4. If both are missing, each adapter follows its documented fallback (section 5) and reports a warning.

If a provider refuses saved state, the gateway tries once more without it and reports `reasoning_state_missing`. This happens only before any output has reached the client.

Two provider details are kept as well. OpenAI's `phase` on assistant messages is part of the saved state. Gemini receives tool schemas as `parametersJsonSchema`, so that ordinary JSON Schema works without conversion.

State is tied to the provider, the model and the credential that created it. When a conversation moves to another provider, the old state is dropped and only the visible content is sent.

Retention and encryption are covered in [SECURITY.md](SECURITY.md), section 9.

## 5. Gateway providers

### 5.1 OpenAI

- **Base URL:** `https://api.openai.com/v1`. **Auth:** `Authorization: Bearer`.
- **Upstream:** `POST /responses` with `store: false`.

**Why not Chat Completions.** OpenAI's migration guide says that, starting with GPT-5.4, Chat Completions does not support tool calling with a `reasoning_effort` other than `none`. Its reasoning guide adds that GPT-6 Astra, GPT-6.2 Astra and GPT-6.2 Sol reject `none`, and that function calling with GPT-6 Astra or GPT-6.1 Sol needs the Responses API. Passing requests through to Chat Completions would therefore break every coding harness on current models.

| Chat Completions | Responses |
|---|---|
| `messages` | `input` items; system and developer messages keep their position |
| `tool_calls`, `tool` messages | `function_call` and `function_call_output` items |
| `tools[].function` | Flattened tool. `strict` is set explicitly, because omitting it makes Responses attempt strict mode |
| `reasoning_effort` | `reasoning.effort` |
| `response_format` | `text.format` |
| `max_tokens`, `max_completion_tokens` | `max_output_tokens` |
| `n > 1` | Refused with a clear error **[confirm]** |

- `store` defaults to true in the Responses API and keeps responses for at least 30 days. The gateway always sends `false`. Stateless responses include `encrypted_content` by default.
- Some models reject `temperature` and `top_p`. The adapter removes them when the model is known to reject them and reports it.
- **Rate limits:** `x-ratelimit-*`, `retry-after-ms`.

### 5.2 Anthropic

- **Base URL:** `https://api.anthropic.com`. **Auth:** `Authorization: Bearer`; Anthropic now documents `x-api-key` as a legacy fallback. **Version header:** `anthropic-version: 2026-10-21`.
- **Upstream:** `POST /v1/messages`.

**Why not Anthropic's OpenAI-compatible endpoint.** Anthropic describes it as mainly for testing and comparison, not as a long-term or production solution for most uses. It ignores `reasoning_effort` and tool `strict`, returns no thinking, and does not support prompt caching.

| Topic | Rule |
|---|---|
| System messages | Leading ones become `system`. Later ones stay in place as `role: "system"` where the model supports it. Moving them would invalidate earlier thinking blocks |
| `max_tokens` | Required upstream. If the client omits it, the model's `max_tokens` from the registry is used |
| `temperature`, `top_p`, `top_k` | Removed from the API in version 2026-10-21, where sending them returns 400. Dropped and reported |
| `reasoning_effort` | `output_config.effort`, limited to levels listed in `capabilities.effort` |
| `thinking` | Omitted unless the client sets it. Valid values differ by model, so the registry's `capabilities.thinking.types` decides |
| `tool_choice: "required"` or a named tool | Several current models return 400. The gateway refuses with an explanation and does not change it to `auto`, because that would change the meaning |
| `response_format: json_schema` | `output_config.format` |
| `response_format: json_object` | No equivalent; refused with a hint to use `json_schema` |
| Tool results | All results for one assistant turn go in a single user message |
| Assistant prefill | Rejected by Claude 4.6 and later; the upstream error is passed on |

- **Append-only history.** Current models check that `system`, `tools` and earlier messages have not changed since a thinking block was produced. The adapter must be deterministic: the same client history must always produce the same bytes. This has its own test.
- **Missing thinking.** If state is missing for part of a conversation, the adapter omits all thinking blocks from it. Dropping only some can fail the check. **[confirm]**
- **Finish reasons:** `end_turn` and `stop_sequence` become `stop`; `max_tokens` and `model_context_window_exceeded` become `length`; `tool_use` becomes `tool_calls`; `refusal` becomes `content_filter`; `schema_enforcement_failed` becomes a 502 error, because its content must not be used.
- **Streaming:** named SSE events with no `[DONE]`. `message_delta` usage is cumulative. Unknown event types must be ignored.
- **Errors:** 529 `overloaded_error` becomes 503. A spend-cap 429 has no `retry-after` and must not be retried.
- **Credential test:** `GET /v1/models?limit=1`.

### 5.3 Google Gemini

- **Base URL:** `https://generativelanguage.googleapis.com/v1beta`. **Auth:** `x-goog-api-key` header, never the `?key=` query parameter, which would end up in logs.
- **Upstream:** `POST /models/{model}:streamGenerateContent?alt=sse`.

**Choice of API.** Google now recommends its Interactions API for new projects and calls `generateContent` legacy but fully supported. `generateContent` is used for v1 because it is stateless and maps directly onto a message history, whereas Interactions stores requests by default. The choice is contained in this one adapter and should be reviewed before 1.0.

| Topic | Rule |
|---|---|
| Roles | `assistant` becomes `model`; tool results become `functionResponse` parts in a user turn |
| Parallel calls | All `functionCall` parts, then all `functionResponse` parts. Interleaving them returns 400 |
| Signatures | Returned on the exact part they came from. For parallel calls only the first part has one |
| Missing signature | Google documents a placeholder, `skip_thought_signature_validator`, for history that came from another model. The adapter uses it and reports a warning |
| `reasoning_effort` | Thinking level or budget, depending on the model family |
| Schemas | Only a subset of JSON Schema is accepted; unsupported keywords are removed and reported **[confirm]** |

- **Finish reasons:** `STOP` becomes `stop`, or `tool_calls` when calls are present; `MAX_TOKENS` becomes `length`; safety reasons become `content_filter`; `MALFORMED_FUNCTION_CALL` and `MALFORMED_RESPONSE` become errors.
- **Usage:** output tokens are `candidatesTokenCount` plus `thoughtsTokenCount`.
- **Keys:** unrestricted standard keys are now rejected. The connection test recognises that response and explains the fix.

### 5.4 DeepSeek

- **Base URL:** `https://api.deepseek.com`. **Auth:** Bearer. **Upstream:** Chat Completions.
- Thinking is on by default. It is switched with `thinking: {"type": "enabled" | "disabled"}`, and `reasoning_effort` accepts `low`, `high` and `max`, with other names mapped to those.
- Output reasoning arrives in `reasoning_content`.
- **When `tools` is present, `reasoning_content` from every earlier turn must be sent back, or the API returns 400.** If it cannot be recovered, the gateway sends the request with thinking disabled and reports a warning. **[confirm]**
- In thinking mode, `temperature`, `presence_penalty` and `frequency_penalty` have no effect and raise no error. The gateway reports them as ignored.
- **Errors:** 402 means insufficient balance and maps to `provider_billing`. 422 maps to 400.
- Model names can be aliases of newer models, so the model named in the response may differ from the one requested.

### 5.5 Groq

- **Base URL:** `https://api.groq.com/openai/v1`. **Auth:** Bearer. **Upstream:** Chat Completions.
- Returns 400 if `logprobs`, `top_logprobs`, `logit_bias` or `messages[].name` is present, or if `n` is not 1. These are removed and reported, except `n > 1`, which is refused.
- A `temperature` of 0 is converted to `1e-8` by Groq.
- `reasoning_format: raw` with tools or JSON mode returns 400. The adapter sends `parsed` for reasoning models and reads `message.reasoning`.
- **Rate limits:** `x-ratelimit-*`. The request headers describe a daily limit and the token headers a per-minute limit. `retry-after` is sent only with a 429.

### 5.6 Ollama

- **Base URL:** set by the user, default `http://localhost:11434`. **Auth:** none locally.
- **Upstream:** native `POST /api/chat`, which streams newline-delimited JSON.

**Why the native API.** Ollama's OpenAI-compatible endpoint documents no request field for context size. The native API accepts `options.num_ctx`. Without it, a coding harness can be given a 4k window by default on many machines.

- `tool_choice` is not supported. `auto` is accepted, `none` is applied by removing the tools, and `required` or a named tool is refused.
- Images must be base64. Image URLs are refused; the gateway does not fetch them.
- `num_ctx` comes from the connection's settings. The UI warns that a larger value uses more memory.
- **Docker:** inside a container, `localhost` is the container. The setup guide uses `http://host.docker.internal:11434` and the connection test recognises this mistake.

## 6. Other providers

Catalog adapters ship in v1. The gateway notes are recorded now so that the shared `OpenAIChatAdapter` is designed for them.

| Provider | Base URL | Differences that matter |
|---|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` | Errors can arrive inside a 200 response, including midway through a stream. Reasoning is in `reasoning` and `reasoning_details`, and the latter must be sent back unchanged in tool loops. **RouteDock sends no `HTTP-Referer`,** because a new value creates a public app listing by default |
| Mistral | `https://api.mistral.ai/v1` | The request schema forbids unknown fields. It uses `random_seed` and has no `max_completion_tokens`. `content` can be an array containing thinking parts, which must be flattened for ordinary clients. A 402 with code 2314 means billing is not enabled, not that the key is wrong |
| Together AI | `https://api.together.ai/v1` | Reasoning is in `reasoning` or `reasoning_content` depending on the model. Extra finish reason `eos`. A retired model can be redirected to its replacement |
| Fireworks AI | `https://api.fireworks.ai/inference/v1` | `max_tokens` is lowered without notice when it exceeds the context, unless a setting is sent. `reasoning_effort` and `thinking` together are refused. Model IDs contain several slashes |
| Cerebras | `https://api.cerebras.ai/v1` | Reasoning is in `reasoning`. Images must be base64. Tokens are reserved from `max_completion_tokens`, so a large value can cause early rate limiting |
| xAI | `https://api.grok.com/v1` | **Chat Completions is officially deprecated** in favour of Responses, though still served. On it, some penalty and `stop` parameters return 400. The older `api.x.ai` address still answers |

Reasoning text has at least five shapes across providers: `reasoning`, `reasoning_content`, `reasoning_details`, thinking parts inside `content`, and `<think>` tags. The gateway returns `reasoning_content` in every case, because LlamaIndex, AutoGen, the Vercel AI SDK and LiteLLM already read it. Each adapter maps it back to the provider's own shape on the next turn.

## 7. Parameters: pass, translate, drop or refuse

| Situation | Action |
|---|---|
| Supported with the same meaning | Pass |
| Supported under another name | Translate |
| Unsupported, and leaving it out only affects tuning | Drop, and list it in `x-routedock-dropped-params` |
| Unsupported, and leaving it out changes the meaning | Refuse with 400 `unsupported_parameter` |
| Unknown | Drop and report. Provider-specific fields go in `routedock.provider_options` |

Dropping is the default for tuning parameters because harnesses often send `temperature` whatever the model. Setting `routedock.strict: true` turns every drop into an error.

## 8. Errors and retries

| Upstream | Gateway status | `code` | Retried |
|---|---|---|---|
| 401, 403 | 502 | `provider_auth` | No |
| 402 | 502 | `provider_billing` | No |
| 404 for a model | 404 | `model_not_found` | No |
| 400, 422 | 400 | `provider_rejected_request` | No |
| 429 with a wait time | 429 | `provider_rate_limited` | At most once, if the wait is short |
| 429 for quota or spend | 429 | `provider_quota` | No |
| 500 to 504, 529 | 503 | `provider_unavailable` | Twice, with backoff and jitter |
| Timeout before the first byte | 504 | `provider_timeout` | Once |

An upstream 401 becomes 502, not 401. A 401 from the gateway means that the RouteDock key is wrong, and harnesses react to it by asking the user to log in again.

Nothing is retried once any output has reached the client. There is no automatic switch to another provider in v1: it would change cost and data handling without the user's knowledge.

## 9. Testing

- **Fixtures:** request and response pairs for each adapter, written from documented examples.
- **Mock providers:** a local HTTP server per wire format that can stream slowly, split a UTF-8 character across chunks, stop midway, return each error, and enforce the rules above. For example, the Gemini mock returns 400 when a signature is missing.
- **Contract suite:** every adapter passes the same tests for text, tools, parallel tools, multi-step tools, streaming, cancellation and errors.
- **Live suite:** opt-in through environment variables, never in default CI, capped at a few cents per run. It resolves the **[confirm]** items above.
