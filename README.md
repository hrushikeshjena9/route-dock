# RouteDock

**Every AI model. Every harness. One connection.**

RouteDock is a free, self-hosted web application. Find an AI model, compare its price and limits, connect your own provider account, and get a ready configuration for the coding tool or agent framework you use.

You bring your own keys. Providers bill you directly, and RouteDock adds no charge and sells no credits.

![The Models page with filters, prices and capabilities](docs/images/models.png)

## What it does

- **Find models.** Search and filter twelve providers by price, context window and capability. Every value names its source and date. A value that no source states is shown as "Unknown".
- **Compare.** Put up to four models side by side and estimate what a request costs.
- **Connect providers.** Keys are encrypted before they are stored and are never shown again.
- **Connect harnesses.** Choose a tool and a model. RouteDock checks whether they work together, then writes the configuration for you to copy. It never changes files on your computer, and the configuration never contains a key.
- **Use one gateway.** An OpenAI-compatible API with streaming and tool calling, plus the native formats that Claude Code and Codex need.
- **Try models.** Send one prompt to up to four models and compare the answers, speed and cost.

![A harness connection with its compatibility check and configuration](docs/images/connect.png)

## Status: 0.1, early

RouteDock works from end to end against test servers that imitate each provider. Please know what has **not** been confirmed yet:

- **No request has been sent to a paid provider.** The adapters follow the providers' documentation. Plain answers, streaming and tool calls were confirmed with a real Ollama server.
- **No generated configuration has been run in its real harness.** Each one is marked "Not tested yet" until someone does. [Reports are welcome](CONTRIBUTING.md#report-a-harness-result).
- **The Docker setup has not been run yet.** The CI workflow builds and starts it.

## Install

You need Node.js 24 or newer and PostgreSQL 16 or newer, on macOS or Linux. Install RouteDock:

```bash
npm i -g routedock
```

Then start it:

```bash
routedock start
```

The first start shows a one-time link for creating the administrator account. Ctrl+C stops RouteDock.

Settings and data are in the folder `.routedock` in your home folder. RouteDock runs a private PostgreSQL there and does not touch other databases. To use your own server, set `DATABASE_URL` in `.routedock/.env`.

RouteDock then runs at <http://localhost:3100> and its gateway at <http://localhost:4100/v1>. Both accept connections only from your own computer. Read [Self-hosting](docs/SELF_HOSTING.md) before you open them to a network.

> **Keep a copy of `ROUTEDOCK_MASTER_KEY` from `.routedock/.env`.** Stored provider keys cannot be read without it.

### From the source code

In this folder, `npm i` installs what is needed, and `npm start` builds and starts RouteDock. Settings and data then stay in this folder, in `.env` and `.data`.

### With Docker

Docker brings its own PostgreSQL. Run these in the folder with the source code.

```bash
npm run setup
```

```bash
docker compose up -d --build
```

```bash
docker compose logs server
```

The first command creates `.env` with new random secrets. [Without Node.js on your computer](docs/SELF_HOSTING.md#create-env-without-nodejs) you can create the file by hand. The log shows the link for the administrator account.

## Support

### Providers

| | Model catalog | Gateway and playground |
|---|---|---|
| OpenAI, Anthropic, Google Gemini, DeepSeek, Groq, Ollama | Yes | Yes |
| OpenRouter, Mistral, xAI, Together AI, Fireworks AI, Cerebras | Yes | Planned |

### Harnesses

| Level | Harnesses |
|---|---|
| Full: files and steps | Claude Code (Claude models only), OpenAI Codex CLI (OpenAI models only), OpenCode, Zed, Aider, Grok Build CLI |
| Guided: steps in the tool's settings | Cline |
| Limited: needs a public HTTPS address | Grok Build desktop (formerly Cursor) |
| Legacy: no longer maintained by its makers | Continue, AutoGen |
| Not possible: explained in the app | Devin Desktop (formerly Windsurf), Roo Code |
| Frameworks, full | LangChain, LlamaIndex, CrewAI, Vercel AI SDK, LiteLLM, Microsoft Agent Framework |

The reasons and sources are in [Harness adapters](docs/HARNESS_ADAPTERS.md).

## Where the model data comes from

Each instance reads the providers' own APIs, [models.dev](https://models.dev) and, unless you turn it off, OpenRouter's public model list. A small set of reviewed entries is kept in [`catalog/`](catalog/). Data confirmed by the provider and community data are marked differently. Details: [Model registry](docs/MODEL_REGISTRY.md).

Prices can be out of date and costs are estimates. The provider's bill is what counts.

## Documentation

`npm run site` shows the guides for using RouteDock as a website at <http://localhost:3200>. The files below also cover how it is built.

| | |
|---|---|
| [Self-hosting](docs/SELF_HOSTING.md) | Settings, updates, backups, reverse proxy |
| [API reference](docs/API_REFERENCE.md) | Gateway and control API |
| [Architecture](docs/ARCHITECTURE.md) | Structure and decisions |
| [Provider adapters](docs/PROVIDER_ADAPTERS.md) | How requests are translated |
| [Harness adapters](docs/HARNESS_ADAPTERS.md) | What each harness needs |
| [Security design](docs/SECURITY.md) | Threats and protections |
| [Product specification](docs/PRODUCT_SPEC.md), [Roadmap](docs/ROADMAP.md) | Purpose and next steps |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md).

RouteDock is an independent project. It is not affiliated with the providers and tools it names. Their names belong to their owners.

[MIT License](LICENSE)
