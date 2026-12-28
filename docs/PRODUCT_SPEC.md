# RouteDock product specification

Status: describes version 0.1.

**Every AI model. Every harness. One connection.**

RouteDock is a free, open-source, self-hosted web application. Developers use it to find AI models, compare them, connect their own provider accounts, and configure the coding tool or framework they already use.

## 1. The problem

A developer who wants to use a particular model in a particular tool has to answer several questions, each documented somewhere else:

- Which providers offer it, and at what price?
- Does it support tools, vision or a large enough context?
- Does my tool speak that provider's API format?
- What exactly goes in the configuration file, and does the address end in `/v1`?

Wrong answers often fail late. A configuration can work for a simple chat and then break on the second step of a coding task.

## 2. What RouteDock does

1. Discover models.
2. Search and filter.
3. Compare price and context.
4. Inspect capabilities.
5. Check availability.
6. Connect provider credentials.
7. Select a model.
8. Choose a harness.
9. Generate configuration.
10. Copy, apply and test.

### Principles

- **Bring your own key.** RouteDock sells nothing and has no credits.
- **Unknown is an answer.** Missing data is shown as "Unavailable" with no guess.
- **Every fact has a source.** Each value shows where it came from and when.
- **Honest compatibility.** "OpenAI-compatible" is not treated as proof that something works.
- **Your machine is yours.** RouteDock generates files and never writes to your computer.

### Not in scope

- A general chatbot. The playground exists to test models.
- Selling or reselling model access.
- Automatic switching between providers.
- Desktop agents that edit local files.
- A public hosted service. This specification covers self-hosting only.

## 3. Users

| User | Needs |
|---|---|
| Individual developer | Try a new model in an existing tool in minutes |
| Agent builder | Compare tool calling, context and price; get working client code |
| Small team | Shared instance with separate accounts, keys and limits |
| Local model user | Connect Ollama and understand its real context limit |

## 4. Navigation

Overview, Models, Compare, Providers, Harness Hub, Playground, API Keys, Documentation, Settings.

A command menu (`Cmd/Ctrl K`) reaches every page, model and harness. Administrators also see **Catalog review** under Settings.

## 5. Features

### 5.1 Models

A dense table on desktop and a list on mobile.

- **Search:** name, identifier, provider, family, capability, modality.
- **Filters:** provider; free, paid or local; maximum input price; maximum output price; minimum context; recommended for coding; reasoning; vision; image generation; audio; tools; open weights; streaming.
- **Sort:** popularity, lowest cost, largest context, recently updated, best capability match.
- **Also:** favourites, recently viewed, and up to four models selected for comparison.

Acceptance:

- A filter that hides models with unknown data says how many it hid and can include them.
- Filters are in the URL.
- A model without prices never appears as free or cheapest.

### 5.2 Model page

Overview, provider, prices with conditions and history, context, maximum output, capabilities, modalities, API features, availability, documentation link, and connection instructions. The main button is **Connect Model**, which opens the harness flow with the model selected.

Acceptance: each value shows its source and date on hover, on focus and on tap.

### 5.3 Compare

Two to four models side by side: input price, output price, context, maximum output, reasoning, coding, vision, tools, availability.

- Verified, community and missing values look different, and not only by colour.
- "Best" is marked only among known values and never where a condition makes the comparison misleading.
- A cost calculator takes input and output tokens and uses conditional prices.

### 5.4 Providers

- Add, replace, test and delete credentials. Several accounts per provider, one default, and assignment of a model to an account.
- States: Connected, Needs attention, Not tested.
- Test results explain the cause: wrong key, no credit, restricted key, unreachable server.
- Deleting an account lists what depends on it first.

The six gateway providers are marked "Gateway". The others are marked "Catalog" and "Gateway support planned".

### 5.5 Harness Hub

The central feature; see [HARNESS_ADAPTERS.md](HARNESS_ADAPTERS.md).

- A grid of harnesses with project status and support level.
- A guided flow: harness, model, account, check, configuration, instructions, test.
- Discontinued and unsupported tools stay visible with an explanation.

Acceptance:

- No secret ever appears in generated configuration.
- A blocked combination cannot generate configuration and says why.
- A connection is "Working" only after a real request from that harness has arrived.

### 5.6 Playground

- Choose one to four models and accounts, and send the same prompt to all.
- Streaming output, time to first token, total time, token usage, estimated cost, and errors per model.
- Shows reasoning when the provider returns it, and lists parameters that were dropped.
- Conversations stay in the browser session and are not saved on the server.
- Before the first run, a note says that requests use the user's own provider account.

### 5.7 API Keys

Create, name, limit and revoke keys. The full key is shown once. Each key shows its last use and where it is used.

### 5.8 Overview

Connected providers, connection health, favourites, recent models, usage, harness connections and recent requests. Quick actions: Discover models, Compare models, Connect provider, Connect harness, Open playground.

- **New instance:** a three-step start (connect a provider, choose a model, connect a harness) in place of empty charts.
- **Recommendations** follow stated rules, for example "supports tools, at least 64k context, available on your connected providers". The rule is shown. Nothing is presented as intelligent when it is a filter.

### 5.9 Settings and documentation

Theme, profile, health-check interval, data retention, sync schedule, users, catalog review. Documentation is part of the application and works offline.

## 6. Design

Quiet, dense and fast, in the manner of tools developers already like. No copied branding.

| Element | Direction |
|---|---|
| Colour | Neutral greys and one accent. Status colours only for status |
| Type | One sans-serif for interface, one monospace for identifiers, prices and code. Tabular figures |
| Structure | 1px borders, small radii, almost no shadow. No gradients |
| Themes | Light and dark designed together; follows the system by default |
| Motion | Under 200 ms, only to show cause and effect. Respects reduced-motion settings |
| Icons | Provider and harness names as text or neutral monograms unless a brand's terms allow its logo |

Requirements:

- WCAG 2.2 AA contrast, full keyboard use, visible focus, labelled controls.
- Usable from 360 px wide. Wide tables become lists rather than shrinking.
- Every page has designed loading, empty, error and partial-data states.
- Every visible control works. Unfinished features are not shown.

## 7. Supported integrations

| | v1 | Later |
|---|---|---|
| **Catalog** | OpenAI, Anthropic, Gemini, DeepSeek, Groq, Mistral, xAI, Together AI, Fireworks AI, Cerebras, OpenRouter, Ollama | Others through adapters |
| **Gateway** | OpenAI, Anthropic, Gemini, DeepSeek, Groq, Ollama | The other six |
| **Harnesses, full** | Claude Code, Codex CLI, OpenCode, Zed, Aider, LangChain, LlamaIndex, CrewAI, Vercel AI SDK, LiteLLM | |
| **Harnesses, guided, limited or legacy** | Cline, Continue, Grok Build desktop (formerly Cursor), AutoGen | |
| **Suggested additions** | Grok Build terminal tool, Microsoft Agent Framework | |
| **Not supported** | Roo Code (shut down), Devin Desktop, formerly Windsurf (no custom endpoint) | Reviewed if they change |

### Which gateway models work in which harness

| | Claude Code | Codex CLI | Harnesses using Chat Completions |
|---|---|---|---|
| OpenAI | No | **Yes** | Yes |
| Anthropic | **Yes** | No | Yes |
| Gemini, DeepSeek, Groq, Ollama | No | Later | Yes |

"Yes" means that a route exists by design. The compatibility check still applies to each model, and nothing has been tested with a real harness yet.

## 8. Quality targets

These are goals to measure, not results.

| Area | Target |
|---|---|
| Gateway overhead | Under 30 ms added to time to first token, 95th percentile, against a local mock |
| Model table | Filter response under 200 ms with 5,000 models |
| Accessibility | No serious automated findings on any page |
| Setup | A new user reaches a working harness connection by following only the README |

## 9. Success

RouteDock collects no telemetry, so success is judged by public signals: harness reports with version numbers, catalog corrections contributed by users, and issues that describe wrong data. A wrong price or a false "compatible" is treated as a serious bug.
