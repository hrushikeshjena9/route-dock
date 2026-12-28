# Model registry

Status: describes version 0.1. Facts about external services were checked on 2026-12-26.

The registry collects model metadata from providers, records where each value came from, and serves it to the UI and the gateway. Its main rule is that a value without a source is not a value. Missing data is stored as `NULL` and shown as "Unavailable".

## 1. What the sources actually publish

No two providers publish the same metadata, and most publish no prices through their API.

| Provider | Catalog endpoint | Key needed | Context | Max output | Price | Capabilities | Retirement date |
|---|---|---|---|---|---|---|---|
| OpenAI | `GET https://api.openai.com/v1/models` | Yes | No | No | No | No | `shutdown_date` |
| Anthropic | `GET https://api.anthropic.com/v1/models` | Yes | `max_input_tokens` | `max_tokens` | No | Detailed `capabilities` object | `lifecycle`, `retires_at` |
| Gemini | `GET https://generativelanguage.googleapis.com/v1beta/models` | Yes | `inputTokenLimit` | `outputTokenLimit` | No | `thinking`, `supportedGenerationMethods` only | No |
| DeepSeek | `GET https://api.deepseek.com/models` | Yes | `context_window` | `max_output_tokens` | No | Modalities, effort levels | No |
| Groq | `GET https://api.groq.com/openai/v1/models` | Yes | `context_window` | `max_completion_tokens` | No | No | `active` flag |
| Cerebras | `GET https://api.cerebras.ai/public/v1/models` | **No** | `limits.max_context_length` | `limits.max_completion_tokens` | Yes, USD per token | Yes | `deprecated` flag |
| OpenRouter | `GET https://openrouter.ai/api/v1/models` | **No** | `context_length` | `top_provider.max_completion_tokens` | Yes, USD per token | `supported_parameters`, modalities | `expiration_date` |
| Ollama | `GET {base}/api/tags`, `POST {base}/api/show` | No (local) | See section 5 | No | Not applicable (local) | `capabilities` array | Not applicable |
| Mistral | `GET https://api.mistral.ai/v1/models` | Yes | `max_context_length` | No | No | `capabilities` object | `deprecation`, with replacement |
| xAI | `GET https://api.grok.com/v1/models` and `/v1/language-models` | Yes | First endpoint only | No | Yes, US cents per 100M tokens | Modalities, effort levels | No |
| Together AI | `GET https://api.together.ai/v2/supported-models` | Yes | `contextLength`, as a string | No | Yes, USD per 1M | `features`, modalities | `status` |
| Fireworks AI | `GET https://api.fireworks.ai/v1/accounts/fireworks/models` | Yes | `contextLength` | No | Not from this endpoint | `supportsTools`, `supportsImageInput` | `deprecationDate` |

What follows from this:

- **OpenAI's API returns identifiers only.** Context, price and capabilities are published on documentation pages, not in the API.
- **Only four providers return prices: OpenRouter, Cerebras, xAI and Together.** The rest need a reviewed manual entry or a third-party dataset.
- **Each of those four uses its own unit.** OpenRouter and Cerebras send USD per token as strings, Together sends USD per million, and xAI sends US cents per 100 million tokens. Every adapter converts to one unit and has a test with a hand-checked example, because a mistake here would be wrong by a factor of thousands.
- **Maximum output is missing for five of them:** OpenAI, Mistral, xAI, Together and Fireworks.
- **Without any provider key, only OpenRouter, Cerebras and Ollama can be read directly.** Everything else in a fresh install comes from the seed data in section 3.

## 2. Provenance and trust

Provenance is recorded per field, not per model. A model page can show a context window from the provider's API beside a price from a community dataset, and the reader can tell which is which.

| Tier | Source | UI label |
|---|---|---|
| `official_api` | The provider's own catalog endpoint | Verified |
| `official_docs` | A provider documentation page, entered or confirmed by a reviewer, with its URL | Verified |
| `local_runtime` | The user's own Ollama server | Reported by your server |
| `aggregator` | models.dev | Community data |
| `none` | No source | Unavailable |

Rules:

1. A higher tier wins. A lower tier never overwrites it, but a disagreement opens a review item.
2. `Verified` expires. When `verifiedAt` is older than the freshness window (default 7 days for APIs, 30 days for documentation entries), the label becomes "Verified on <date>" in a muted style.
3. A price belongs to an **offering**, meaning one model at one provider. An OpenRouter price is never shown as the original vendor's price.
4. Nothing is inferred from a model's name.
5. A failed sync never clears existing values. It leaves the old timestamps, so the data ages visibly.

`estimated` is not a tier. The one derived number in the product, request cost, is labelled as an estimate wherever it appears.

## 3. Sources used

**Provider adapters (`official_api`).** Each instance calls the provider with the user's own key, or with no key where the endpoint is public.

**models.dev (`aggregator`).** A community database of model specifications and prices, MIT licensed, served as JSON at `https://models.dev/api.json`. On 2026-12-26 it covered 11 of the 12 initial providers. The exception is local Ollama, which it cannot describe. As a spot check, its OpenAI input and output prices were compared with the standard table on OpenAI's pricing page. Every model found in that table agreed. The one mismatch flagged was a dated GPT-4o snapshot that the script had matched against a different table. This is encouraging, not proof, so the data keeps its "Community data" label.

**Reviewed entries (`official_docs`).** YAML files in `catalog/providers/<provider>.yaml`, changed through pull requests. Every value carries a `source` URL and a `verified_at` date, and CI rejects entries without them.

```yaml
# Shape only. Real entries carry real values and a real source.
- id: <provider model id>
  fields:
    context_window: { value: <int>, source: <url>, verified_at: <date> }
  pricing:
    - { component: input, usd_per_mtok: <decimal>, source: <url>, verified_at: <date> }
```

**Not used:** scraping HTML pages at runtime. Pages change without notice, and a parser that misreads a table would publish a wrong price as verified. OpenAI, Anthropic, Groq and Ollama serve Markdown versions of their documentation, so a maintainer script may draft a pull request from them. A person still approves it.

### OpenRouter terms

OpenRouter documents its Models API for integration into applications. Its Terms of Service (last updated 2026-08-31) also prohibit automated copying of information on the site or services, and access for developing a competing service. How those clauses apply to RouteDock is a legal question that this document does not settle. Until it is settled:

- The OpenRouter adapter is a normal provider adapter. Each self-hosted instance reads the documented endpoint for its own use.
- The repository contains no copy of OpenRouter data.
- `ROUTEDOCK_CATALOG_OPENROUTER=false` turns it off.

A public hosted RouteDock would need permission first. This is listed as an open question in [ROADMAP.md](ROADMAP.md).

## 4. Pricing model

One number each for input and output cannot represent current pricing. Examples from official sources:

- **OpenAI:** requests above 272,000 input tokens are charged at a higher rate for the whole request, and cache writes have their own price.
- **DeepSeek:** peak and off-peak rates differ by a factor of two, by UTC hour and weekday.
- **OpenRouter:** `pricing.overrides` carries both kinds of condition. Its routing models report `-1`, meaning variable.

`ModelPricing` therefore stores one row per component and condition:

| Column | Meaning |
|---|---|
| `component` | `input`, `output`, `cache_read`, `cache_write`, `reasoning`, `image`, `audio_input`, `audio_output`, `request` |
| `amountUsd` | `Decimal(20,10)`; never a float |
| `unit` | `per_1m_tokens`, `per_image`, `per_request`, and so on |
| `conditions` | JSON validated by Zod: `minInputTokens`, `utcDays`, `utcStart`, `utcEnd`, `serviceTier` |
| `effectiveFrom`, `effectiveTo` | Price history. A change closes the old row and adds a new one |
| `source`, `sourceUrl`, `verifiedAt` | Provenance |

Handling rules:

- Per-token strings are converted with decimal arithmetic. `"0.0000003"` per token becomes `0.3` per 1M tokens.
- A negative price means "Variable". It is stored without an amount and sorts last. If this were missed, OpenRouter's `openrouter/auto` would top every "lowest cost" list.
- An override with an unknown condition is skipped and flagged. OpenRouter's documentation asks clients to do this.
- Announced changes can be entered in advance with a future `effectiveFrom`. Google, for example, has announced that cache writes on Gemini 4 models will be charged from 12 January 2027.
- `0` means free only when the source states `0`. A missing price is "Unavailable", never free.
- **Free** means both input and output are explicitly zero. **Local** means Ollama, which has no token price but does use the user's hardware. A provider's rate-limited free tier is neither and is shown as a note.

**Lowest cost** sorts by a blended price of three parts input to one part output at default conditions. The formula is shown in a tooltip. Models without both prices sort last.

## 5. Context windows

`contextWindow` is what the provider documents. Ollama needs more care, because the model's trained limit is not what the server will actually use.

On the development machine, `POST /api/show` for one model returned a trained context of 262,144 tokens, but `num_ctx 16384` and `serving_context_length: 16384`. A second model returned no `serving_context_length` at all. Ollama's documentation says the default on machines with less than 24 GiB of VRAM is 4k, and recommends at least 64,000 tokens for agents and coding tools.

So for Ollama the registry stores both `contextWindow` (trained) and `servingContextLength`. Compatibility checks use the second. When it is absent, they warn that the effective context is unknown and link to Ollama's instructions.

## 6. Capabilities

`ModelCapability` holds one row per model offering and capability, with a `support` value of `supported`, `unsupported` or `unknown` and its own provenance.

| Capability | Accepted evidence |
|---|---|
| `tools`, `structured_output`, `streaming` | Capability or parameter lists in a provider API; provider documentation |
| `reasoning` | Anthropic `capabilities.thinking`, Gemini `thinking`, DeepSeek `effort`, OpenRouter `reasoning`, Ollama `thinking` |
| `vision`, `audio_input`, `audio_output`, `image_generation` | Input and output modalities |
| `open_weights` | OpenRouter `is_open_weight`, models.dev `open_weights`, provider documentation |
| `coding` | See below |

**Coding.** None of the catalogs examined has a yes/no field for coding ability. The filter is therefore named "Recommended for coding by its provider" and needs a documentation source that says so. OpenRouter also returns third-party benchmark scores. Showing those is left out of v1 because their licensing has not been checked.

`unknown` is never treated as `unsupported`. The vision filter hides models with unknown support by default and says how many it hid.

## 7. Availability

Listing a model, being able to use it, and the provider being up are separate facts and are stored separately.

| Fact | Source |
|---|---|
| Listed | The model appeared in the latest successful catalog sync |
| Accessible | The user's own key listed it |
| Provider status | The provider's public status page |
| Observed | Results of this instance's own gateway requests |

Status values:

| Status | Condition |
|---|---|
| Operational | A successful check or request within the freshness window, and no current incident |
| Degraded | A reported partial incident, or an elevated error rate in recent observations |
| Unavailable | A reported major outage, or consecutive connection failures |
| Unknown | No check, or the last check is stale |

Rules:

- Checks use catalog endpoints and status pages. They never send a prompt, so they cost no tokens.
- The default interval is 15 minutes with jitter, only for providers that have a connection. The freshness window is twice the interval.
- A stale result becomes **Unknown**. It does not stay Operational.
- A 401 or 403 is a credential problem on that connection, not a provider outage. A 429 is recorded as "rate limited", not as down.
- Every status shows when it was checked and how.

Status pages checked: `status.openai.com`, `status.claude.com` and `groqstatus.com` all answer `/api/v2/summary.json`. `status.deepseek.com` returned 404 for that path, so DeepSeek relies on its catalog endpoint. Mistral, Cerebras and Fireworks also serve the Statuspage format, and Together serves a different JSON format. OpenRouter and xAI refused automated JSON requests and offer only an RSS feed, so they rely on their catalog endpoints.

## 8. Synchronisation

```
discover -> validate (Zod) -> normalise -> diff -> apply or queue for review -> record SyncRun
```

- Every adapter returns `DiscoveredModel[]`, in which every optional field carries its own provenance.
- Payloads are validated permissively: unknown fields are ignored, and a malformed model is skipped and counted rather than failing the run.
- Pagination is followed. Anthropic returns 20 models per page by default and uses `after_id`.
- Defaults that hide models are overridden. OpenRouter returns only text-output models unless `output_modalities=all` is sent.
- xAI needs two endpoints merged by `id`, because only one has the context length and only the other has modalities.
- Defaults: provider catalogs every 6 hours, models.dev every 24 hours. Both are configurable, and "Sync now" is available to administrators.
- A lease in the database stops two processes from syncing the same source at once.
- A model that disappears is marked `delisted` after two consecutive successful syncs without it. It is never deleted, because favourites and usage records refer to it.
  - OpenRouter and Cerebras publish a complete list, so only that list counts. Being named by models.dev does not keep a model alive.
  - The other providers show their list only to a key, and one key may see less than another. Their models are delisted when no connected account lists them and models.dev does not either.
  - When an administrator accepts a mass removal, those models are delisted at once. A later run that would remove even more is held again.

### Changes that need review

The sync applies ordinary changes and queues suspicious ones in `ModelReview`:

- A price that changes by more than 50%, or moves to or from zero.
- A context window that shrinks.
- Two sources that disagree.
- More than 20% of a provider's models disappearing in one run. In this case the whole run is held.

Administrators can accept, reject or override. An override needs a source URL, is recorded in the audit log, and is flagged when upstream later changes.

## 9. Identity

- **Offering key:** `(providerId, providerModelId)`. This is what the gateway and harness configurations use.
- **Family:** groups the same model across providers, such as `gpt-oss-120b` at Groq and Cerebras. It is set only from an explicit mapping (models.dev `canonical_model_id`, a Hugging Face identifier, or a reviewed entry), never from similar names.
- **Gateway ID:** `<provider>/<providerModelId>`, split at the first slash only. OpenRouter identifiers contain slashes themselves, as in `openrouter/openai/gpt-6.3-astra`.
- **Aliases:** DeepSeek accepts retired names and serves them with a newer model. Aliases are stored with the model they currently resolve to and are shown as aliases.

## 10. Popularity

RouteDock has no usage data to rank from, and it collects no telemetry. "Most popular" uses OpenRouter's documented `sort=most-popular` order, which it defines as most tokens processed in the last week. The UI says "Popular on OpenRouter". When that source is turned off, the option is replaced by "Most used on this instance". Models without a rank sort last.
