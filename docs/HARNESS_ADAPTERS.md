# Harness adapters

Status: describes version 0.1. Harness facts were checked against official documentation or source on 2026-12-26. **No configuration here has been run in a real harness yet.** The application says so for each one, until a tested version is recorded in its manifest.

## 1. Main findings

1. **One API format is not enough.** Codex accepts only the Responses API; its source contains an explicit error for `wire_api = "chat"`. Claude Code speaks only the Anthropic Messages format. A gateway with only `/v1/chat/completions` cannot serve either. RouteDock therefore adds `/v1/messages` and `/v1/responses` (see [API_REFERENCE.md](API_REFERENCE.md)).
2. **The market changed during 2026.** Of the ten coding harnesses requested, Roo Code has shut down, Continue is no longer maintained, and Cursor and Windsurf have new names and owners.
3. **Two of the ten cannot be given a generated configuration.** Devin Desktop (formerly Windsurf) documents no custom endpoint. Cursor's desktop app has only a settings screen, and cannot reach a server on the user's own machine.
4. **Defaults for unknown models are often wrong.** Claude Code assumes a 1M context window and OpenCode assumes 200K. Generated configuration must state the real limits.

5. **AutoGen is archived.** Microsoft directs new work to its Agent Framework, which RouteDock supports as well.
6. **Several frameworks switch API format by themselves.** LangChain and LiteLLM can choose the Responses API from a model's name, and LlamaIndex defaults to the old text completions endpoint. Generated code must fix the format explicitly.

## 2. Support matrix: coding harnesses

| Harness | Project status | API format | Custom endpoint | Method | Support |
|---|---|---|---|---|---|
| Claude Code | Active | Anthropic Messages | Yes, no `/v1` | `settings.json` and environment | **Full, Claude models only** |
| OpenAI Codex CLI | Active | Responses | Yes, with `/v1` | `~/.codex/config.toml` | **Full, models with a Responses route** |
| OpenCode | Active (V2) | Chat, Responses or Messages | Yes, with `/v1` | `opencode.json` | **Full** |
| Zed | Active | Chat or Responses | Yes, with `/v1` | `settings.json` | **Full** |
| Cline | Active, joining Replit | Chat | Yes, with `/v1` | Settings screen or CLI | **Guided steps** |
| Aider | No release since February 2026 | Chat | Yes | `.aider.conf.yml` and `.env` | **Full**, marked "low activity" |
| Continue | Acquired by Cursor, unmaintained | Chat (set explicitly) | Yes, with `/v1` | `~/.continue/config.yaml` | **Legacy** |
| Grok Build desktop (formerly Cursor) | Renamed 2026-11-30 | See section 5.8 | Not in the key-setup documentation | Settings screen | **Limited**, public HTTPS only |
| Devin Desktop (formerly Windsurf) | Renamed 2026-06-02 | None documented | **No** | None | **Not supported** |
| Roo Code | **Shut down 2026-05-15** | Chat | Settings screen | None | **Not supported** |
| Grok Build CLI (`grok`) | Active | Chat, Responses or Messages | Yes | TOML file | **Full** |

The Grok Build terminal tool was not in the original list. It has a documented TOML configuration, reads its key from an environment variable, and supports all three formats. It is a better target than the desktop app.

Harnesses that are not supported still appear in the Harness Hub, with the reason and a link. Hiding them would leave users guessing.

## 3. Support matrix: agent frameworks

| Framework | Status | Language | Class | Model ID | Support |
|---|---|---|---|---|---|
| LangChain | Active | Python, TypeScript | `ChatOpenAI` | As is | **Full** |
| LlamaIndex | Active in Python; TypeScript version archived | Python | `OpenAILike` | As is | **Full**, Python only |
| CrewAI | Active | Python | `LLM` | `openai/` + ID | **Full** |
| Vercel AI SDK | Active | TypeScript | `createOpenAICompatible` | As is | **Full** |
| LiteLLM | Active; two compromised releases in 2026 | Python, proxy | `completion()`, YAML | `openai/` + ID | **Full**, pinned version |
| Microsoft Agent Framework | Active; AutoGen's successor | Python (.NET later) | `OpenAIChatCompletionClient` | As is | **Full**, added to the original list |
| AutoGen | **Archived**, no security fixes | Python | `OpenAIChatCompletionClient` | As is | **Legacy** |

All of them use Chat Completions with a base URL that includes `/v1`, run wherever their language runs, and read the key from an environment variable named in the generated code.

## 4. Architecture

### 4.1 Adapter interface

```ts
interface HarnessAdapter {
  readonly manifest: HarnessManifest;
  /** Harness-specific checks, run after the shared ones. */
  check(input: HarnessInput): CompatibilityIssue[];
  /** Pure function. HarnessInput has no field for a secret. */
  generate(input: HarnessInput): GeneratedSetup;
}

interface HarnessManifest {
  id: string;
  name: string;
  formerNames: string[];
  kind: "coding" | "framework";
  lifecycle: "active" | "low_activity" | "legacy" | "discontinued";
  support: "full" | "guided" | "limited" | "legacy" | "unsupported";
  platforms: ("macos" | "linux" | "windows" | "wsl")[];
  configMethod: "file" | "environment" | "ui" | "code" | "none";
  apiFormats: ApiFormat[];
  endpoint: { custom: boolean; includesV1: boolean; reachableFrom: "local" | "public_https" };
  modelId: { prefix?: string; forbidden?: string[]; notes: string };
  apiKey: { method: "env" | "env_reference" | "ui" | "derived_env"; variable?: string };
  files: { format: "json" | "jsonc" | "yaml" | "toml" | "dotenv" | "ts" | "py"; path: PerPlatform<string>; scope: "user" | "project" }[];
  docs: { url: string; checkedAt: string }[];
  limitations: Limitation[];
  requires: { streaming: boolean; tools: "required" | "optional" };
  testedVersions: string[]; // empty until someone has actually run it
}

interface GeneratedSetup {
  files: { path: string; content: string; mode: "create" | "merge"; downloadable: boolean; commitSafe: boolean }[];
  environment: { name: string; purpose: string }[];   // names only, never values
  steps: Step[];
  verify: Step[];
  warnings: CompatibilityIssue[];
}
```

The adapters are in `packages/harnesses`. The `Harness` and `HarnessAdapter` database rows are synced from the manifests, so the code is the source of truth.

Existing files are the normal case. When a harness's file probably already exists, the output is labelled "merge into", not "replace", and is not offered as a download.

### 4.2 Two connection modes

| Mode | The harness connects to | Key used | When |
|---|---|---|---|
| Gateway | RouteDock | RouteDock key | Default. One key, usage tracking, translation between formats |
| Direct | The provider | The user's own provider key, set by them | The provider natively speaks the harness's format, and the user wants no middle step |

Direct mode never shows or uses a credential stored in RouteDock.

### 4.3 The ten-step flow

| Step | What happens |
|---|---|
| 1. Open Harness Hub | Searchable grid with status and support level |
| 2. Choose a harness | Manifest details and limitations |
| 3. Choose a model | Incompatible models stay visible, disabled, with the reason |
| 4. Choose an account | Provider account and connection mode |
| 5. Compatibility check | Results grouped as Blocked, Warning, Info |
| 6. Generate | Config for the chosen operating system |
| 7. Instructions | Install link and steps |
| 8. Copy | Config copied. A dedicated RouteDock key can be created and is shown once, separately |
| 9. Apply | The user edits their own files |
| 10. Test | See below |

**How the test works.** RouteDock cannot run a harness for the user. It offers two checks and names each for what it proves:

- **Route check.** RouteDock sends one small request through the same key, model and format. This proves the gateway side. It uses a few tokens, so the user must click it.
- **Harness check.** Each connection has its own key, so the page can wait for the first real request with that key and report "Received a request from this connection at 14:02". This proves the harness side.

A connection is shown as "Working" only after the second check.

### 4.4 Compatibility checks

| Check | Blocked | Warning |
|---|---|---|
| API format | No route from the harness's format to this model | The request is translated, not native |
| Endpoint | The harness needs public HTTPS and RouteDock's URL is local or HTTP | |
| Authentication | The harness cannot send a custom key | The key can only be set in a settings screen |
| Model name | Contains a character the harness forbids | A prefix or alias is added |
| Streaming | The harness needs it and the model does not support it | Support is unknown |
| Tool calling | The harness needs tools and the model does not support them | Support is unknown |
| Structured output | A framework feature depends on it and it is unsupported | Only partly supported |
| Reasoning parameters | | Effort levels are mapped or dropped; reasoning state is needed and the cache is off |
| Context window | | Below the harness's documented minimum, or unknown |
| Lifecycle | Discontinued | Legacy or low activity |
| Evidence | | The configuration has not been tested with a real version yet |

Unknown is a warning. It never passes silently, and it never blocks, with one exception: a harness whose configuration cannot be written without the number. That is Zed, which requires the context window.

## 5. Coding harness details

Placeholders: `<ORIGIN>` is RouteDock's address without `/v1`; `<MODEL>` is the gateway model ID.

### 5.1 Claude Code

- **Platforms:** macOS 13+, Windows 10 1809+, Linux, WSL.
- **Format:** `POST /v1/messages`, sent with `?beta=true`. `count_tokens` is optional.
- **File:** `~/.claude/settings.json`, under `env`. **Key:** `ANTHROPIC_AUTH_TOKEN`, exported in the shell.

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "<ORIGIN>",
    "ANTHROPIC_MODEL": "claude-opus-5-6"
  }
}
```

- **Claude models only.** Anthropic's gateway documentation says it "doesn't support routing Claude Code to non-Claude models through any gateway." RouteDock follows that and blocks other models with this explanation. Some providers, including Ollama, publish their own guides for doing so. RouteDock links to neither side as an endorsement.
- **Pass-through.** Anthropic asks gateways to forward headers and body fields as open lists, leave `system` unchanged, forward `ping` events, and return error bodies unmodified. The route therefore avoids the canonical format entirely.
- Bare Claude model IDs are used, not `anthropic/...`, because Claude Code sets its defaults by recognising the ID.
- **Check:** `/status` in Claude Code.
- **Documentation:** [gateways](https://code.claude.com/docs/en/llm-gateway), [protocol](https://code.claude.com/docs/en/llm-gateway-protocol)

### 5.2 OpenAI Codex CLI

- **Platforms:** macOS, Linux, Windows, WSL.
- **File:** `~/.codex/config.toml`. Project-level files ignore provider settings, so only the user-level file is generated.

```toml
model = "<MODEL>"
model_provider = "routedock"

[model_providers.routedock]
name = "RouteDock"
base_url = "<ORIGIN>/v1"
wire_api = "responses"
env_key = "ROUTEDOCK_API_KEY"
```

- The top-level keys must come before the first table. The merge instructions say so.
- Model names in Codex's own catalog work as they are. For other names Codex uses generic settings unless it is given a catalog file whose format depends on the Codex version. v1 therefore supports OpenAI models. Other models follow after the catalog format has been studied.
- Reserved provider IDs include `openai` and `ollama`.
- **Check:** `/status`, then send a short prompt.
- **Documentation:** [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference), [gateway compatibility](https://learn.chatgpt.com/docs/enterprise/gateway-compatibility)

### 5.3 OpenCode

- **Platforms:** macOS, Linux, Windows.
- **File:** `~/.config/opencode/opencode.json`, or `opencode.json` in a project. The V2 format is generated. V1 cannot read it, and the page says so.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "model": "routedock/<KEY>",
  "providers": {
    "routedock": {
      "name": "RouteDock",
      "env": ["ROUTEDOCK_API_KEY"],
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": { "baseURL": "<ORIGIN>/v1" },
      "models": {
        "<KEY>": {
          "modelID": "<MODEL>",
          "capabilities": { "tools": true, "input": ["text"], "output": ["text"] },
          "limit": { "context": 0, "output": 0 }
        }
      }
    }
  }
}
```

- `limit` is filled from the registry. If a value is unknown, the block is left out and the user is told that OpenCode will assume 200,000 and 32,000.
- Model keys cannot contain `#`.
- **Later improvement:** OpenCode can read models, limits and prices from an OpenRouter-shaped `/v1/models`, which would remove the per-model block.
- **Documentation:** [providers](https://opencode.ai/docs/providers/)

### 5.4 Zed

- **Platforms:** macOS 12+, Linux, Windows.
- **File:** `~/.config/zed/settings.json` on macOS and Linux. The Windows path was found in the source, not the documentation.
- **Key:** Zed builds the variable name from the provider ID, so `routedock` reads `ROUTEDOCK_API_KEY`.

```json
{
  "language_models": {
    "openai_compatible": {
      "routedock": {
        "api_url": "<ORIGIN>/v1",
        "available_models": [
          {
            "name": "<MODEL>",
            "display_name": "<DISPLAY_NAME>",
            "max_tokens": 0,
            "capabilities": { "tools": true, "images": false, "parallel_tool_calls": false, "prompt_cache_key": false }
          }
        ]
      }
    }
  }
}
```

- `max_tokens` is the context window, despite its name. If the context is unknown, RouteDock refuses to generate the file instead of guessing. You can still set Zed up by hand if you know the number.
- Applies to Zed's own agent and assistant features, not to external agents or edit prediction.
- **Documentation:** [API access](https://zed.dev/docs/ai/use-api-access)

### 5.5 Cline

- **Platforms:** VS Code family, JetBrains, CLI, desktop beta for macOS and Windows.
- **Method:** Settings, API Provider, "OpenAI Compatible". Enter `<ORIGIN>/v1`, the key and `<MODEL>`.
- No environment variable reference for the key was found, so Cline stores the key itself. The page says this.
- No file is generated. The settings file exists, but its format appears only in the source.
- Cline accounts and credits are closing as part of the move to Replit. Using your own provider continues to work.
- **Documentation:** [OpenAI Compatible](https://docs.cline.bot/provider-config/openai-compatible), [Replit notice](https://docs.cline.bot/joining-replit)

### 5.6 Aider

- **Platforms:** macOS, Linux, Windows.
- **Files:** `.aider.conf.yml` with `model: openai/<MODEL>`, and environment variables `OPENAI_API_BASE` and `OPENAI_API_KEY`.
- The `openai/` prefix is required.
- **Not confirmed yet:** whether the base URL should include `/v1`, and whether IDs with further slashes work. The documentation is silent on both.
- `OPENAI_API_KEY` is a generic name that other tools also read. The instructions suggest setting it for one command only.
- Installs LiteLLM as a dependency; see [SECURITY.md](SECURITY.md), section 1.
- **Documentation:** [OpenAI-compatible APIs](https://aider.chat/docs/llms/openai-compat.html)

### 5.7 Continue (legacy)

- **Files:** `~/.continue/config.yaml` and `~/.continue/.env`.
- `useResponsesApi: false` is always written, because Continue otherwise sends some model names to `/responses`.
- The key is referenced as `${{ secrets.ROUTEDOCK_API_KEY }}`. The editor extensions cannot read shell variables, so it goes in `~/.continue/.env`.
- `capabilities: [tool_use]` is written only when the registry confirms tool support.
- The repository is marked read-only after a final 2.0.0 release, so nothing new will be fixed.
- **Documentation:** [docs.continue.dev](https://docs.continue.dev)

### 5.8 Grok Build desktop, formerly Cursor (limited)

- **Method:** a settings screen only. No file is generated.
- The API key help page does not describe a base URL override. Another official page mentions one, and staff have described it on the forum. Whether it survived the November rename is unconfirmed.
- Requests go through the vendor's servers, which also receive the key. The endpoint must therefore be reachable over public HTTPS. **A RouteDock instance on `localhost` or a private network cannot be used**, and the flow stops there.
- Staff have said the override also affects built-in models while it is on, and have confirmed a bug that sent Responses-format requests to `/chat/completions`. Whether it is fixed is unconfirmed.
- The page recommends the terminal tool instead.

### 5.9 Grok Build terminal tool (suggested addition)

```toml
[models]
default = "routedock"

[model.routedock]
model = "<MODEL>"
name = "<DISPLAY_NAME>"
base_url = "<ORIGIN>/v1"
env_key = "ROUTEDOCK_API_KEY"
api_backend = "chat_completions"
context_window = 0
```

- **File:** `~/.grok/config.toml`, user level only.
- **Not confirmed yet:** whether it can reach a local address, and whether it still needs a vendor account.
- **Documentation:** [settings](https://docs.grok.com/build/settings)

### 5.10 Not supported

- **Devin Desktop, formerly Windsurf.** The desktop documentation describes no custom endpoint. Only a separately licensed air-gapped federal build has one.
- **Roo Code.** The extension was shut down on 15 May 2026 and its repository is archived.

## 6. Agent framework details

Every example reads `ROUTEDOCK_API_KEY` from the environment. Values marked "registry" are filled from the model's data. If a value is unknown, the generator uses the cautious setting and adds a comment.

### 6.1 LangChain

```python
import os
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    model="<MODEL>",
    base_url="<ORIGIN>/v1",
    api_key=os.environ["ROUTEDOCK_API_KEY"],
    use_responses_api=False,
    stream_usage=True,
)
```

- `use_responses_api=False` is always written. Without it, the class picks the Responses API for some model names even with a custom base URL.
- It drops reasoning fields, so tool loops depend on the gateway's reasoning cache.
- [Documentation](https://docs.langchain.com/oss/python/integrations/chat/openai)

### 6.2 LlamaIndex

```python
import os
from llama_index.llms.openai_like import OpenAILike

llm = OpenAILike(
    model="<MODEL>",
    api_base="<ORIGIN>/v1",
    api_key=os.environ["ROUTEDOCK_API_KEY"],
    is_chat_model=True,
    is_function_calling_model=True,  # registry
    context_window=0,                # registry
)
```

- The defaults are unsuitable: the legacy completions endpoint, no tools, and a context of 3,900 tokens. All three are always set.
- It sends `temperature=0.1` by default. The gateway drops it for models that reject it.
- [Source](https://github.com/run-llama/llama_index/tree/main/llama-index-integrations/llms/llama-index-llms-openai-like)

### 6.3 CrewAI

```python
import os
from crewai import LLM

llm = LLM(
    model="openai/<MODEL>",
    custom_openai=True,
    base_url="<ORIGIN>/v1",
    api_key=os.environ["ROUTEDOCK_API_KEY"],
)
```

- **Prefix trap:** exactly one leading `openai/` is removed. The gateway model `openai/gpt-6.2-sol` must be written `openai/openai/gpt-6.2-sol`. The generator always adds the prefix, and a test covers this case.
- [Documentation](https://docs.crewai.com/en/concepts/llms)

### 6.4 Vercel AI SDK

```ts
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

export const routedock = createOpenAICompatible({
  name: "routedock",
  baseURL: "<ORIGIN>/v1",
  apiKey: process.env.ROUTEDOCK_API_KEY,
  includeUsage: true,
});
// routedock("<MODEL>")
```

- `@ai-sdk/openai` is not used, because its default is the Responses API.
- `supportsStructuredOutputs` is set from the registry.
- [Documentation](https://ai-sdk.dev/providers/openai-compatible-providers)

### 6.5 LiteLLM

```yaml
model_list:
  - model_name: <DISPLAY_NAME>
    litellm_params:
      model: openai/<MODEL>
      api_base: <ORIGIN>/v1
      api_key: os.environ/ROUTEDOCK_API_KEY
    model_info:
      mode: chat
```

- The same prefix trap as CrewAI applies.
- `mode: chat` prevents a switch to the Responses API for some model names.
- The instructions pin a version, exclude 1.82.7, 1.82.8 and 1.107.0, and never use `latest`.
- [Documentation](https://docs.litellm.ai/docs/providers/openai_compatible)

### 6.6 Microsoft Agent Framework (suggested addition)

```python
import os
from agent_framework.openai import OpenAIChatCompletionClient

client = OpenAIChatCompletionClient(
    model="<MODEL>",
    base_url="<ORIGIN>/v1",
    api_key=os.environ["ROUTEDOCK_API_KEY"],
)
```

- The similarly named `OpenAIChatClient` uses the Responses API.
- [Documentation](https://learn.microsoft.com/en-us/agent-framework/agents/providers/openai)

### 6.7 AutoGen (legacy)

- Same class name, from `autogen_ext.models.openai`.
- `model_info` is required for names it does not know. It must state `vision`, `function_calling`, `json_output` and `family`; these come from the registry.
- The page leads with the archive notice and links to Microsoft's migration guidance.
- [Repository](https://github.com/microsoft/autogen)

## 7. Keeping this accurate

- Each manifest records when its documentation was last checked. After 60 days the UI shows the date as a warning.
- A scheduled CI job checks that documentation links still resolve, and opens an issue when a harness repository is archived or has no release for six months. This is a prompt for a person: Continue and Aider both still report `archived: false`.
- An issue template collects reports of the form "works" or "broken" with a version number. `testedVersions` changes only through a reviewed pull request.

## 8. Tests

- Snapshot tests for each adapter, operating system and mode.
- Every generated file is parsed again by a real parser for its format and validated against the harness's published schema where one exists.
- Hostile model names, display names and URLs cannot break out of the format.
- A canary secret never appears in any output.
- Each cell in the compatibility table in section 4.4 has at least one test.
- Before release, each "Full" harness is run by hand against the mock provider, including a multi-step tool call, and its version recorded.
