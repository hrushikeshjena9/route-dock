# API reference

Status: describes version 0.1.

RouteDock has two separate HTTP APIs:

| API | Prefix | Used by | Authentication |
|---|---|---|---|
| Gateway | `/v1` | Harnesses and applications | RouteDock API key |
| Control | `/api` | The web interface | Session cookie |

A gateway key cannot call the control API, and a session cookie cannot call the gateway.

# Part 1: Gateway

## 1. Endpoints

| Method | Path | Models in v1 | Handling |
|---|---|---|---|
| POST | `/v1/chat/completions` | All gateway providers | Translated through the canonical format |
| POST | `/v1/responses` | OpenAI | Pass-through |
| POST | `/v1/messages` | Anthropic | Pass-through |
| POST | `/v1/messages/count_tokens` | Anthropic | Pass-through |
| GET | `/v1/models` | All models the key may use | |
| GET | `/v1/models/{id}` | | |

The original brief asked for the first endpoint. The other two are added because Codex accepts only Responses and Claude Code only Messages. Both send requests to a provider that already speaks the same format, so they are pass-through and much simpler than the translated route.

**Pass-through** means that RouteDock checks the key, resolves the model, replaces the credential, forwards the body and streams the answer back unchanged. It reads usage from the stream as it goes by. It does not remove unknown fields. The one change to the body is the `model` value, when it carries a `<provider>/` prefix.

## 2. Authentication

```
Authorization: Bearer rdk_...
```

`x-api-key: rdk_...` is also accepted, for clients that use the older Anthropic convention.

## 3. Model selection

- `<provider>/<model>`, for example `openai/gpt-6.3-astra`. Only the first slash separates the provider.
- On `/v1/messages` and `/v1/responses`, a bare model ID is accepted, because the route determines the provider. Harnesses rely on recognising bare names.
- On `/v1/chat/completions`, a bare ID is accepted only if exactly one connected provider offers it. Otherwise the error lists the choices.

**Which account is used:** the account pinned to the API key, then the account assigned to that model, then the provider's default account. The one used is returned in `x-routedock-account`.

## 4. POST /v1/chat/completions

```bash
curl "$ROUTEDOCK_GATEWAY_URL/v1/chat/completions" \
  -H "Authorization: Bearer $ROUTEDOCK_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "deepseek/deepseek-flash",
    "messages": [{"role": "user", "content": "Explain SSE in one sentence."}],
    "stream": true
  }'
```

### Request fields

| Field | Notes |
|---|---|
| `model` | Required |
| `messages` | Required. Roles `system`, `developer`, `user`, `assistant`, `tool` |
| `stream`, `stream_options.include_usage` | |
| `max_completion_tokens`, `max_tokens` | The first wins if both are sent. Checked against the model's published maximum when it is known |
| `tools`, `tool_choice`, `parallel_tool_calls` | Depends on provider and model |
| `response_format` | `text`, `json_object`, `json_schema` |
| `reasoning_effort` | Mapped to the provider's levels |
| `temperature`, `top_p`, `stop`, `seed`, penalties | Dropped and reported where unsupported |
| `n` | Only 1 |
| `routedock` | Extension object, below |

Provider differences are in [PROVIDER_ADAPTERS.md](PROVIDER_ADAPTERS.md).

### Extension fields

On the request:

```json
{
  "routedock": {
    "strict": false,
    "provider_options": { "anthropic": { "...": "..." } }
  }
}
```

`strict: true` turns dropped parameters into errors. `provider_options` is passed to the named provider only, and ignored for others.

On the response message:

```json
{
  "role": "assistant",
  "content": "...",
  "reasoning_content": "...",
  "routedock": { "provider_state": "opaque-string" }
}
```

- `reasoning_content` is readable reasoning text, when the provider returns any. The name follows DeepSeek's.
- `provider_state` should be sent back unchanged with the message on the next turn. Clients that drop it still work through the server-side cache, unless that is disabled.

### Streaming

Server-sent events with `chat.completion.chunk` objects, ending with `data: [DONE]`.

- A comment line (`: keep-alive`) is sent every 15 seconds while the provider is silent.
- If the provider fails after output has started, the stream carries an `error` object and closes **without** `[DONE]`. A cut-off answer cannot be mistaken for a complete one.
- When the client disconnects, the upstream request is cancelled.

### Finish reasons

`stop`, `length`, `tool_calls`, `content_filter`. The provider's own value is in `routedock.native_finish_reason`.

## 5. Response headers

| Header | Meaning |
|---|---|
| `x-request-id` | RouteDock's request ID, also shown in the dashboard |
| `x-routedock-provider`, `x-routedock-account` | Where the request went |
| `x-routedock-upstream-request-id` | For contacting the provider's support |
| `x-routedock-dropped-params` | Parameters that were not sent |
| `x-routedock-warnings` | Warning codes: `reasoning_state_missing`, `max_tokens_clamped`, `model_not_in_catalog` |
| `retry-after` | Passed on from the provider when present |

## 6. Errors

```json
{
  "error": {
    "message": "Anthropic rejected the stored credential. Update it under Providers.",
    "type": "provider_error",
    "code": "provider_auth",
    "param": null,
    "routedock": { "provider": "anthropic", "upstream_status": 401, "request_id": "req_..." }
  }
}
```

| Status | `code` | Meaning |
|---|---|---|
| 400 | `invalid_request` | The body failed validation |
| 400 | `unsupported_parameter` | This model cannot do this, and ignoring it would change the meaning |
| 400 | `provider_rejected_request` | The provider refused the request |
| 401 | `invalid_api_key` | The RouteDock key is missing, wrong, revoked or expired |
| 403 | `model_not_allowed` | The key is not permitted to use this model |
| 404 | `model_not_found` | |
| 409 | `no_provider_account` | No account is connected for this provider |
| 429 | `rate_limited` | RouteDock's own limit for the key |
| 429 | `budget_exceeded` | The key's estimated monthly budget is used up |
| 429 | `provider_rate_limited`, `provider_quota` | The provider's limit |
| 502 | `provider_auth`, `provider_billing` | The provider refused the stored credential or the account has no credit |
| 502 | `invalid_provider_response` | The answer could not be used |
| 503 | `provider_unavailable` | |
| 504 | `provider_timeout` | |

A 401 always refers to the RouteDock key. A provider's own 401 becomes 502, so that a harness does not ask the user to log in again for the wrong reason.

On the pass-through routes, provider errors keep their original status and body, apart from that one rule. Errors raised by RouteDock itself use the format of the route.

## 7. GET /v1/models

The standard OpenAI list, with extra fields named as OpenRouter names them so that tools which already read that format can use them.

```json
{
  "object": "list",
  "data": [{
    "id": "provider/model",
    "object": "model",
    "created": 0,
    "owned_by": "provider",
    "name": "Display name",
    "context_length": null,
    "top_provider": { "max_completion_tokens": null },
    "architecture": { "input_modalities": ["text"], "output_modalities": ["text"] },
    "supported_parameters": ["tools"]
  }]
}
```

Unknown values are `null` or left out. `pricing` is included only when known. Only models from connected providers that the key may use are listed.

## 8. Usage and cost

Each request is recorded with input, output, cached and reasoning tokens as reported by the provider. If a provider reports no usage, the counts are stored as unknown and are not estimated.

Cost is an **estimate**, calculated from the price that applied at the time, including long-context and time-of-day conditions. If a needed price is missing, the cost is "Unavailable". The provider's invoice is the final figure.

# Part 2: Control API

JSON over HTTPS. Validated with Zod schemas shared with the web application. Lists use `?cursor=&limit=`. An OpenAPI document is generated from the same schemas at `/api/openapi.json`.

## Session

| Method | Path | |
|---|---|---|
| GET | `/api/session` | Current user, and whether the first account still has to be created |
| POST | `/api/setup` | Create the first administrator |
| POST | `/api/invites/accept` | Create an account from an invitation |

Sign-in and sign-out are handled by Better Auth under `/api/auth/`.

## Models

| Method | Path | |
|---|---|---|
| GET | `/api/models` | Search, filter and sort models |
| GET | `/api/models/{id}` | One model with the source of every value |
| GET | `/api/models/{id}/price-history` | Current and earlier prices |
| GET | `/api/compare` | Up to four models side by side |
| PUT | `/api/favorites/{id}` | Add a favourite |
| DELETE | `/api/favorites/{id}` | Remove a favourite |
| PUT | `/api/models/{id}/account` | Always use one account for this model |
| DELETE | `/api/models/{id}/account` | Go back to the default account |

Filter parameters: `q`, `provider`, `family`, `capability`, `inputModality`, `outputModality`, `price=free|paid|local`, `maxInputPrice`, `maxOutputPrice`, `minContext`, `favorites`, `connected`, `includeUnknown`, `includeInactive`.
Sort values: `popular`, `price`, `context`, `updated` (most recently released), `match`, `name`.

The answer includes counts for each filter, and the number of models hidden because a value is unknown. `match` counts how many of the selected capabilities are confirmed, then sorts by price.

## Providers and accounts

| Method | Path | |
|---|---|---|
| GET | `/api/providers` | Providers with their status |
| POST | `/api/providers/{id}/check` | Check a provider's status now |
| GET | `/api/provider-accounts` | Connected accounts, without their credentials |
| POST | `/api/provider-accounts` | Connect an account and test it |
| PATCH | `/api/provider-accounts/{id}` | Rename an account or replace its credential |
| DELETE | `/api/provider-accounts/{id}` | Delete an account and its credential |
| POST | `/api/provider-accounts/{id}/test` | Test a connection without using tokens |
| PUT | `/api/provider-accounts/{id}/default` | Use this account by default |

An account as returned. A stored credential can be replaced but never read:

```json
{ "id": "...", "provider": { "id": "openai", "name": "OpenAI" }, "label": "Personal", "lastFour": "a1b2", "status": "connected", "lastCheckedAt": "..." }
```

## API keys

| Method | Path | |
|---|---|---|
| GET | `/api/keys` | API keys, without their secrets |
| POST | `/api/keys` | Create a key. The full key is returned only here |
| PATCH | `/api/keys/{id}` | Change limits, or revoke |
| DELETE | `/api/keys/{id}` | Delete a key |

## Harnesses

| Method | Path | |
|---|---|---|
| GET | `/api/harnesses` | Coding tools and agent frameworks |
| GET | `/api/harnesses/{id}` | One harness |
| POST | `/api/harnesses/{id}/check` | Compatibility of a harness, model and account |
| GET | `/api/harnesses/{id}/check-models` | Which of these models can work |
| POST | `/api/harnesses/{id}/generate` | Configuration and steps. Never contains a secret |
| GET | `/api/harness-connections` | Saved connections |
| POST | `/api/harness-connections` | Save a connection, with its own key |
| GET | `/api/harness-connections/{id}` | One connection |
| GET | `/api/harness-connections/{id}/setup` | Generate a saved connection's configuration again |
| DELETE | `/api/harness-connections/{id}` | Delete a connection, and optionally revoke its key |
| POST | `/api/harness-connections/{id}/route-check` | Send one small request along the same route. Uses a few tokens |
| GET | `/api/harness-connections/{id}/events` | Server-sent events that report the first request |

`check-models` takes `?ids=` with a list of models separated by commas.

## Activity

| Method | Path | |
|---|---|---|
| GET | `/api/dashboard` | Everything on the Overview page |
| GET | `/api/usage` | Requests, tokens and estimated cost |
| GET | `/api/requests` | Recent requests. Never contains prompts or answers |
| POST | `/api/playground/run` | Stream one answer with the user's own account |

## Settings and administration

| Method | Path | |
|---|---|---|
| GET | `/api/settings` | Instance settings |
| PATCH | `/api/settings` | Change instance settings. Administrators |
| GET | `/api/admin/users` | Users and open invitations. Administrators |
| DELETE | `/api/admin/users/{id}` | Delete a user and everything they own. Administrators |
| POST | `/api/admin/invites` | Create an invitation link. Administrators |
| GET | `/api/admin/reviews` | Catalog changes waiting for a decision. Administrators |
| POST | `/api/admin/reviews/{id}/resolve` | Accept, reject or override a change. Administrators |
| GET | `/api/admin/sync` | Recent catalog updates. Administrators |
| POST | `/api/admin/sync` | Update the catalog now. Administrators |

## Health

| Path | |
|---|---|
| `/healthz` | The process is running |
| `/readyz` | The database is reachable and migrations are applied |

# Versioning

- `/v1` follows the formats it imitates. RouteDock additions stay inside the `routedock` object and `x-routedock-*` headers, except for `reasoning_content` and the extra `/v1/models` fields described above.
- `/api` is internal until 1.0 and may change in any release.
