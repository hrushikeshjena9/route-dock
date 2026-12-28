/** Documentation inside the application. It works offline and matches the installed version. */
export interface Doc { slug: string; title: string; summary: string; body: string }
export const DOCS: Doc[] = [
  { slug: "start", title: "Getting started", summary: "From an empty RouteDock to a connected coding tool.", body: `
RouteDock helps you find a model and use it in the tools you already have. You bring your own provider accounts. RouteDock sells nothing and sends no usage data anywhere.

## Install and start

RouteDock needs Node.js 24 and PostgreSQL 16, or newer. Install it once, and again to update:

\`\`\`bash
npm i -g routedock
\`\`\`

Then start it:

\`\`\`bash
routedock start
\`\`\`

The first start shows a link for creating the administrator account. Press Ctrl+C in the terminal to stop RouteDock. The command \`routedock help\` shows what else it can do.

## Three steps

1. **[Connect a provider](/providers?connect=choose).** Paste an API key, or connect Ollama. RouteDock tests the connection without using tokens.
2. **[Choose a model](/models).** Filter by price, context window and capabilities. Compare up to four.
3. **[Connect a harness](/connect).** Pick your coding tool or framework, check that the combination works, and copy the configuration.

## How a request travels

Your tool sends a request to RouteDock's gateway with a RouteDock key. RouteDock finds the right provider account, passes the request on with your provider key, and streams the answer back. Your provider key never leaves the server.

You can also connect a tool directly to a provider. RouteDock then only writes the configuration and sees no requests.
` },
  { slug: "models", title: "Models and where the data comes from", summary: "What verified, community and unknown mean.", body: `
Every price, limit and capability has a source and a date. Hover over a value, focus it with the keyboard, or tap it to see them.

| Mark | Meaning |
|---|---|
| Solid underline | Confirmed by the provider's own API or documentation, or by your Ollama server |
| Dotted underline | From a public community catalog. Usually right, not confirmed by the provider |
| Unknown | No source states it. RouteDock never fills the gap with a guess |

## Filters and unknown values

A model whose price is unknown never counts as free or as cheapest. When a filter hides models because a value is missing, the page says how many, and you can include them.

## Prices

Prices are US dollars per million tokens. An asterisk means that the price depends on something, such as the length of the prompt or the time of day. The model page lists every condition.

"Lowest cost" compares three input tokens to one output token, which is a common ratio in chat and coding.

## Recommended for coding

This mark appears only where a provider itself recommends the model for coding. A missing mark does not mean that a model is bad at it.

## Suspicious changes

When an update would change a price by more than half, or shrink a context window, RouteDock keeps the old value and asks an administrator under **Settings, Catalog review**.
` },
  { slug: "providers", title: "Providers and accounts", summary: "Keys, defaults, and what each status means.", body: `
## Gateway and catalog providers

The gateway can send requests to **OpenAI, Anthropic, Google Gemini, DeepSeek, Groq and Ollama**. For the other providers RouteDock shows models and prices, and can write configuration that connects a tool directly.

## Several accounts

You can connect several accounts for one provider. RouteDock chooses in this order:

1. the account set for the API key or harness connection,
2. the account assigned to the model,
3. the default account of the provider.

RouteDock never switches to another provider by itself.

## Ollama

The address must be reachable from the RouteDock server, not from your browser. Private addresses are blocked unless the administrator allows them with \`ROUTEDOCK_ALLOWED_PRIVATE_HOSTS\`. \`localhost:11434\` is allowed by default.

Ollama often runs a model with a much smaller context than the model supports. RouteDock shows both numbers and warns when the running context is too small for a coding tool.

## Status

| Status | Meaning |
|---|---|
| Operational | A recent check succeeded |
| Degraded | A status page reports a problem, or some requests fail |
| Unavailable | Checks fail repeatedly, or the provider reports an outage |
| Unknown | There is no recent check. RouteDock does not claim anything |
` },
  { slug: "harnesses", title: "Connecting harnesses", summary: "Support levels, API formats and why some combinations are blocked.", body: `
A harness is the program that runs a model: a coding tool such as OpenCode, or a framework such as LangChain.

## Why some combinations are blocked

Tools speak different API formats, and RouteDock translates only one of them.

| Format | Route | Models |
|---|---|---|
| Chat Completions | \`/v1/chat/completions\` | All gateway providers |
| Anthropic Messages | \`/v1/messages\` | Anthropic only, passed on unchanged |
| Responses | \`/v1/responses\` | OpenAI only, passed on unchanged |

Claude Code speaks only Messages, so it works with Anthropic models. Codex speaks only Responses, so it works with OpenAI models.

## Support levels

- **Full setup:** RouteDock writes the complete configuration.
- **Guided setup:** the tool is configured in its own settings, and RouteDock lists the values.
- **Limited:** works only under the conditions listed on its page.
- **Legacy:** still works, but the project is no longer developed.
- **Not supported:** the tool cannot use a custom address, or no longer exists.

## Keys

Each connection gets its own key that works only for the chosen model. Generated files never contain it. They read it from an environment variable that you set.

## When is a connection working?

Only after a real request with that connection's key has arrived. **Check the route** proves that RouteDock can reach the model. It does not test your tool.

## If nothing arrives

1. Restart the tool, because most read their configuration only at the start.
2. Check that the environment variable is set in the same terminal.
3. Check that the tool can open \`{{GATEWAY_URL}}/healthz\`. Inside a container or on another computer, \`localhost\` is a different machine.
` },
  { slug: "api", title: "Gateway API", summary: "Routes, model names, errors and limits.", body: `
The base URL is \`{{GATEWAY_URL}}/v1\`. Send your RouteDock key as \`Authorization: Bearer <key>\` or \`x-api-key\`.

## Routes

| Route | Purpose |
|---|---|
| \`POST /v1/chat/completions\` | Chat Completions for every gateway provider |
| \`POST /v1/messages\` | Anthropic Messages, passed on unchanged |
| \`POST /v1/messages/count_tokens\` | Token counting, passed on unchanged |
| \`POST /v1/responses\` | OpenAI Responses, passed on unchanged |
| \`GET /v1/models\` | Models this key can use |

## Model names

Use \`<provider>/<model>\`, exactly as shown on the model's page. A name without a provider works when only one of your connected providers offers it.

## Example

\`\`\`python
from openai import OpenAI
import os

client = OpenAI(base_url="{{GATEWAY_URL}}/v1", api_key=os.environ["ROUTEDOCK_API_KEY"])
answer = client.chat.completions.create(
    model="<provider>/<model>",
    messages=[{"role": "user", "content": "Hello"}],
)
print(answer.choices[0].message.content)
\`\`\`

## Parameters a provider does not support

RouteDock leaves them out and names them in the \`x-routedock-dropped-params\` header. Send \`"routedock": {"strict": true}\` to get an error instead.

## Errors

Errors have the usual shape, with a \`code\` and the provider's own status under \`routedock\`.

| Code | Status | Meaning |
|---|---|---|
| \`invalid_api_key\` | 401 | The RouteDock key is missing, wrong, revoked or expired |
| \`model_not_allowed\` | 403 | The key may not use this model |
| \`model_not_found\` | 404 | The name is unknown, or the provider has no gateway support |
| \`rate_limited\`, \`budget_exceeded\` | 429 | A limit of this key |
| \`provider_auth\` | 502 | The provider refused **your provider key** |
| \`provider_unavailable\` | 503 | The provider failed after two retries |

An error after streaming has begun arrives as an event, and the stream ends without \`[DONE]\`.

## Reasoning models and tools

Some providers require their hidden reasoning data back after a tool call, and most tools drop it. RouteDock keeps it encrypted for 24 hours and adds it again. An administrator can turn this off.

The complete description of the management API is at \`{{PUBLIC_URL}}/api/openapi.json\`.
` },
  { slug: "security", title: "Security and privacy", summary: "What is stored, what is not, and how to run RouteDock safely.", body: `
## What is stored

- Provider credentials, encrypted with AES-256-GCM. The master key is in the server's environment, not in the database.
- RouteDock keys as fingerprints. A key is shown once and cannot be recovered.
- For each request: time, model, key, token counts, duration and status.
- Encrypted reasoning data for 24 hours, if the reasoning cache is on.

## What is never stored

Prompts, answers, and complete keys in logs.

## Outside connections

The server contacts the providers you connect, their public status pages, and public model catalogs (models.dev and, unless turned off, OpenRouter). It sends no telemetry. This interface loads nothing from other sites.

## Running it safely

- Keep RouteDock on your own computer or private network. If others reach it, put a reverse proxy with TLS in front.
- Back up the database and the master key separately. Without the key, stored credentials cannot be read.
- Give every tool its own key with a budget.
- Set spending limits at your providers as well. RouteDock's budgets rest on estimates.
` },
];
