import type { HarnessAdapter, ReadyInput } from "./types";
import { clean, context, envList, everywhere, file, has, home, mergeStep, quoteFor, setKeyStep, toJson, toToml, toYaml } from "./write";

const CHECKED = "2026-12-26";
const DESKTOP = ["macOS", "Linux", "Windows"];
const say = "Reply with one short sentence.";
const where = (i: ReadyInput, m: HarnessAdapter["manifest"], n = 0) => m.files[n]?.path[i.platform] as string;
const inputs = (i: ReadyInput) => ["text", ...(has(i, "vision") || i.model.inputModalities.includes("image") ? ["image"] : [])];

export const claudeCode: HarnessAdapter = {
  manifest: {
    id: "claude-code", name: "Claude Code", formerNames: [], kind: "coding", summary: "Anthropic's coding agent for the terminal and editors.",
    lifecycle: "active", statusNote: null, support: "full", platforms: ["macOS 13+", "Linux", "Windows 10+", "WSL"], configMethod: "file", apiFormats: ["messages"],
    endpoint: { custom: true, includesV1: false, reachableFrom: "local" },
    modelId: { notes: "Claude model IDs without a prefix, because Claude Code recognises them by name." },
    apiKey: { method: "env", variable: "ANTHROPIC_AUTH_TOKEN", notes: "Read from the environment." },
    files: [{ format: "json", path: home(".claude/settings.json"), scope: "user" }],
    docs: [
      { label: "LLM gateways", url: "https://code.claude.com/docs/en/llm-gateway", checkedAt: CHECKED },
      { label: "Gateway protocol", url: "https://code.claude.com/docs/en/llm-gateway-protocol", checkedAt: CHECKED },
    ],
    installUrl: "https://code.claude.com/docs/en/setup",
    limitations: ["Claude models only. Anthropic does not support other models in Claude Code through any gateway."],
    testedVersions: [], requires: { streaming: true, tools: "required" },
  },
  check: (i) => (i.model.providerId === "anthropic" ? [] : [{
    level: "blocked", check: "format", title: "Claude Code works with Claude models only",
    detail: "Anthropic's documentation says it does not support routing Claude Code to other models through any gateway. OpenCode, Zed and Cline accept them.",
  }]),
  generate(i) {
    const path = where(i, this.manifest);
    return {
      files: [file({ path, language: "json", mode: "merge", content: toJson({ env: { ANTHROPIC_BASE_URL: i.baseUrl, ANTHROPIC_MODEL: i.model.providerModelId } }) })],
      environment: envList(i, "ANTHROPIC_AUTH_TOKEN"), fields: [],
      steps: [
        mergeStep(path, "the two \"env\" entries"), setKeyStep(i, "ANTHROPIC_AUTH_TOKEN"),
        { title: "Start Claude Code", body: "Use the same terminal, so it can read the key.", command: "claude" },
      ],
      verify: [
        { title: "Check the connection", body: `Type /status. The base URL should be ${i.baseUrl}.` },
        { title: "Send a message", body: "Ask something short. The first request appears on this page." },
      ],
    };
  },
};

export const codex: HarnessAdapter = {
  manifest: {
    id: "codex", name: "OpenAI Codex CLI", formerNames: [], kind: "coding", summary: "OpenAI's coding agent for the terminal.",
    lifecycle: "active", statusNote: null, support: "full", platforms: [...DESKTOP, "WSL"], configMethod: "file", apiFormats: ["responses"],
    endpoint: { custom: true, includesV1: true, reachableFrom: "local" },
    modelId: { notes: "Names from Codex's own catalog work best. Codex uses generic settings for others." },
    apiKey: { method: "env_reference", variable: "ROUTEDOCK_API_KEY", notes: "The file names the variable; the value stays in the environment." },
    files: [{ format: "toml", path: home(".codex/config.toml"), scope: "user" }],
    docs: [
      { label: "Configuration reference", url: "https://learn.chatgpt.com/docs/config-file/config-reference", checkedAt: CHECKED },
      { label: "Gateway compatibility", url: "https://learn.chatgpt.com/docs/enterprise/gateway-compatibility", checkedAt: CHECKED },
    ],
    installUrl: "https://github.com/openai/codex",
    limitations: ["OpenAI models only for now. Codex needs a version-specific catalog file to handle other models well.", "Project-level files cannot set a provider, so the user-level file is used."],
    testedVersions: [], requires: { streaming: true, tools: "required" },
  },
  check: (i) => (i.model.providerId === "openai" ? [] : [{
    level: "blocked", check: "format", title: "Codex is set up for OpenAI models only",
    detail: "Codex needs a catalog file in a format that changes between versions to work properly with other models. RouteDock does not generate one yet.",
  }]),
  generate(i) {
    const path = where(i, this.manifest);
    const content = toToml({
      model: i.model.providerModelId, model_provider: i.connectionId,
      model_providers: { [i.connectionId]: { name: i.connectionName, base_url: i.baseUrl, wire_api: "responses", env_key: i.keyVariable } },
    });
    return {
      files: [file({ path, language: "toml", mode: "merge", content })], environment: envList(i), fields: [],
      steps: [
        { ...mergeStep(path, "these settings"), body: `${mergeStep(path, "these settings").body} The two lines "model" and "model_provider" must come before the first [section] in the file.` },
        setKeyStep(i), { title: "Start Codex", body: "Use the same terminal.", command: "codex" },
      ],
      verify: [{ title: "Check the connection", body: "Type /status, then send a short message. The first request appears on this page." }],
    };
  },
};

export const opencode: HarnessAdapter = {
  manifest: {
    id: "opencode", name: "OpenCode", formerNames: [], kind: "coding", summary: "Open-source coding agent for the terminal and desktop.",
    lifecycle: "active", statusNote: null, support: "full", platforms: DESKTOP, configMethod: "file", apiFormats: ["chat_completions"],
    endpoint: { custom: true, includesV1: true, reachableFrom: "local" },
    modelId: { forbidden: ["#"], notes: "Any ID without a # character." },
    apiKey: { method: "env_reference", variable: "ROUTEDOCK_API_KEY", notes: "The file names the variable; the value stays in the environment." },
    files: [{ format: "json", path: home(".config/opencode/opencode.json"), scope: "user" }],
    docs: [{ label: "Providers", url: "https://opencode.ai/docs/providers/", checkedAt: CHECKED }, { label: "Moving from V1", url: "https://opencode.ai/docs/migrate-v1/", checkedAt: CHECKED }],
    installUrl: "https://opencode.ai/docs/", limitations: ["Uses the version 2 format, which version 1 cannot read."], testedVersions: [], requires: { streaming: true, tools: "required" },
  },
  check: (i) => (i.model.contextWindow === null || i.model.maxOutputTokens === null ? [{
    level: "warning", check: "context", title: "OpenCode will assume its own limits", detail: "The context window or maximum output is unknown, so the limits are left out. OpenCode then assumes 200,000 and 32,000 tokens.",
  }] : []),
  generate(i) {
    const path = where(i, this.manifest);
    const { contextWindow, maxOutputTokens } = i.model;
    const key = i.model.providerModelId;
    const content = toJson({
      $schema: "https://opencode.ai/config.json", model: `${i.connectionId}/${key}`,
      providers: {
        [i.connectionId]: {
          name: i.connectionName, env: [i.keyVariable], package: "@opencode/ai/providers/openai-compatible", settings: { baseURL: i.baseUrl },
          models: {
            [key]: {
              modelID: i.model.id, capabilities: { tools: i.model.capabilities.tools !== "unsupported", input: inputs(i), output: ["text"] },
              ...(contextWindow && maxOutputTokens ? { limit: { context: contextWindow, output: maxOutputTokens } } : {}),
            },
          },
        },
      },
    });
    const model = quoteFor(i.platform)(`${i.connectionId}/${key}`);
    return {
      files: [file({ path, language: "json", mode: "merge", content })], environment: envList(i), fields: [],
      steps: [mergeStep(path, `the "model" line and the "${i.connectionId}" provider`), setKeyStep(i), { title: "Start OpenCode", body: "Use the same terminal.", command: "opencode" }],
      verify: [{ title: "Send one message", body: "The first request appears on this page.", command: `opencode run --model ${model} "${say}"` }],
    };
  },
};

export const zed: HarnessAdapter = {
  manifest: {
    id: "zed", name: "Zed", formerNames: [], kind: "coding", summary: "Fast code editor with a built-in agent.",
    lifecycle: "active", statusNote: null, support: "full", platforms: ["macOS 12+", "Linux", "Windows"], configMethod: "file", apiFormats: ["chat_completions"],
    endpoint: { custom: true, includesV1: true, reachableFrom: "local" }, modelId: { notes: "Any ID." },
    apiKey: { method: "derived_env", variable: "ROUTEDOCK_API_KEY", notes: "Zed builds the variable name from the provider's name. It can also keep the key in the system keychain." },
    files: [{ format: "json", path: { macos: "~/.config/zed/settings.json", linux: "~/.config/zed/settings.json", windows: "%APPDATA%\\Zed\\settings.json" }, scope: "user" }],
    docs: [{ label: "API access", url: "https://zed.dev/docs/ai/use-api-access", checkedAt: CHECKED }], installUrl: "https://zed.dev/docs/installation",
    limitations: ["Works for Zed's own agent and assistants, not for external agents or edit prediction.", "The Windows path comes from Zed's source code, not its documentation."],
    testedVersions: [], requires: { streaming: true, tools: "optional" },
  },
  check: (i) => (i.model.contextWindow === null ? [{
    level: "blocked", check: "context", title: "Zed needs the context window", detail: `Zed requires this number, and no source states it for ${i.model.name}. RouteDock does not guess it.`,
  }] : []),
  generate(i) {
    const path = where(i, this.manifest);
    const variable = `${i.connectionId.toUpperCase().replaceAll("-", "_")}_API_KEY`;
    const content = toJson({
      language_models: {
        openai_compatible: {
          [i.connectionId]: {
            api_url: i.baseUrl,
            available_models: [{
              name: i.model.id, display_name: clean(i.model.name), max_tokens: context(i), ...(i.model.maxOutputTokens ? { max_output_tokens: i.model.maxOutputTokens } : {}),
              capabilities: { tools: i.model.capabilities.tools !== "unsupported", images: inputs(i).includes("image"), parallel_tool_calls: false, prompt_cache_key: false },
            }],
          },
        },
      },
    });
    return {
      files: [file({ path, language: "json", mode: "merge", content })], environment: envList(i, variable), fields: [],
      steps: [
        mergeStep(path, "the provider under \"language_models\""), setKeyStep(i, variable),
        { title: "Start Zed from that terminal", body: "An app opened from the Dock or Start menu does not see the variable. You can also enter the key in Zed's agent settings, which stores it in the system keychain.", command: "zed ." },
      ],
      verify: [{ title: "Send a message", body: `Open the Agent panel, choose "${clean(i.model.name)}" and send a short message. The first request appears on this page.` }],
    };
  },
};

export const cline: HarnessAdapter = {
  manifest: {
    id: "cline", name: "Cline", formerNames: [], kind: "coding", summary: "Open-source coding agent for VS Code, JetBrains and the terminal.",
    lifecycle: "active", statusNote: "Cline is joining Replit. Cline accounts and credits are closing, but using your own provider keeps working.", support: "guided",
    platforms: ["VS Code family", "JetBrains", "Terminal", "Desktop beta"], configMethod: "ui", apiFormats: ["chat_completions"],
    endpoint: { custom: true, includesV1: true, reachableFrom: "local" }, modelId: { notes: "Any ID." },
    apiKey: { method: "ui", variable: null, notes: "Cline has no documented way to read the key from the environment, so it stores the key itself." }, files: [],
    docs: [{ label: "OpenAI Compatible", url: "https://docs.cline.bot/provider-config/openai-compatible", checkedAt: CHECKED }, { label: "Joining Replit", url: "https://docs.cline.bot/joining-replit", checkedAt: CHECKED }],
    installUrl: "https://docs.cline.bot/getting-started/installing-cline", limitations: ["Set up in a settings screen. No file is generated."], testedVersions: [], requires: { streaming: true, tools: "required" },
  },
  generate: (i) => ({
    files: [], environment: [],
    fields: [
      { label: "API Provider", value: "OpenAI Compatible" }, { label: "Base URL", value: i.baseUrl }, { label: "Model ID", value: i.model.id },
      ...(i.model.contextWindow ? [{ label: "Context Window Size", value: String(i.model.contextWindow) }] : []),
      ...(i.model.maxOutputTokens ? [{ label: "Max Output Tokens", value: String(i.model.maxOutputTokens) }] : []),
    ],
    steps: [
      { title: "Open Cline's settings", body: "Click the gear icon in the Cline panel." },
      { title: "Copy the values above", body: "Choose the provider first. The other fields then appear." },
      { title: "Paste the key", body: "Paste it into API Key. Cline stores it on your computer. RouteDock cannot fill it in for you." },
    ],
    verify: [{ title: "Verify", body: "Click Verify, then send a short message. The first request appears on this page." }],
  }),
};

export const aider: HarnessAdapter = {
  manifest: {
    id: "aider", name: "Aider", formerNames: [], kind: "coding", summary: "Pair programming in the terminal, with Git commits.",
    lifecycle: "low_activity", statusNote: "The last release was in February 2026.", support: "full", platforms: DESKTOP, configMethod: "file", apiFormats: ["chat_completions"],
    endpoint: { custom: true, includesV1: true, reachableFrom: "local" }, modelId: { prefix: "openai/", notes: "The openai/ prefix selects the format. It is removed before sending." },
    apiKey: { method: "env", variable: "OPENAI_API_KEY", notes: "A general name that other tools also read." },
    files: [{ format: "yaml", path: everywhere(".aider.conf.yml"), scope: "project" }],
    docs: [{ label: "OpenAI-compatible APIs", url: "https://aider.chat/docs/llms/openai-compat.html", checkedAt: CHECKED }], installUrl: "https://aider.chat/docs/install.html",
    limitations: ["Installs LiteLLM, which had compromised releases in 2026. Avoid LiteLLM 1.82.7, 1.82.8 and 1.107.0.", "The documentation does not say whether the address needs /v1. RouteDock includes it."],
    testedVersions: [], requires: { streaming: false, tools: "optional" },
  },
  generate(i) {
    const path = where(i, this.manifest);
    return {
      files: [file({ path, language: "yaml", commitWarning: true, mode: "merge", content: toYaml({ model: `openai/${i.model.id}`, "openai-api-base": i.baseUrl }) })],
      environment: envList(i, "OPENAI_API_KEY"), fields: [],
      steps: [
        mergeStep(path, "these two lines"),
        { ...setKeyStep(i, "OPENAI_API_KEY"), body: `${setKeyStep(i, "OPENAI_API_KEY").body} Other tools read this variable too, so use a separate terminal for Aider.` },
      ],
      verify: [{ title: "Send one message", body: "The first request appears on this page.", command: `aider --message "${say}"` }],
    };
  },
};

export const continueDev: HarnessAdapter = {
  manifest: {
    id: "continue", name: "Continue", formerNames: [], kind: "coding", summary: "Coding assistant for VS Code and JetBrains.",
    lifecycle: "legacy", statusNote: "Continue was acquired by Cursor. The repository is read-only after a final 2.0.0 release.", support: "legacy", platforms: DESKTOP, configMethod: "file",
    apiFormats: ["chat_completions"], endpoint: { custom: true, includesV1: true, reachableFrom: "local" }, modelId: { notes: "Any ID." },
    apiKey: { method: "env_reference", variable: "ROUTEDOCK_API_KEY", notes: "Editor extensions cannot read shell variables, so the key goes in ~/.continue/.env." },
    files: [{ format: "yaml", path: home(".continue/config.yaml"), scope: "user" }],
    docs: [{ label: "Documentation", url: "https://docs.continue.dev", checkedAt: CHECKED }], installUrl: null, limitations: ["Nothing new will be fixed."], testedVersions: [], requires: { streaming: true, tools: "optional" },
  },
  generate(i) {
    const path = where(i, this.manifest);
    const caps = [...(has(i, "tools") ? ["tool_use"] : []), ...(inputs(i).includes("image") ? ["image_input"] : [])];
    const content = toYaml({
      name: "RouteDock", version: "0.0.1", schema: "v1",
      models: [{
        name: clean(i.model.name), provider: "openai", model: i.model.id, apiBase: i.baseUrl, apiKey: `\${{ secrets.${i.keyVariable} }}`, useResponsesApi: false, roles: ["chat", "edit", "apply"],
        ...(caps.length ? { capabilities: caps } : {}), ...(i.model.contextWindow ? { defaultCompletionOptions: { contextLength: i.model.contextWindow } } : {}),
      }],
    });
    return {
      files: [file({ path, language: "yaml", mode: "merge", content })], environment: envList(i), fields: [],
      steps: [
        mergeStep(path, "the entry under \"models\""),
        { title: `Add the key to ${home(".continue/.env")[i.platform]}`, body: `Add a line that starts with ${i.keyVariable}= followed by the key. Keep this file private and out of Git.` },
      ],
      verify: [{ title: "Send a message", body: "Choose the model in the Continue panel and send a short message. The first request appears on this page." }],
    };
  },
};

export const grokTui: HarnessAdapter = {
  manifest: {
    id: "grok-build-cli", name: "Grok Build CLI", formerNames: [], kind: "coding", summary: "The terminal version of Grok Build.",
    lifecycle: "active", statusNote: null, support: "full", platforms: DESKTOP, configMethod: "file", apiFormats: ["chat_completions", "responses"],
    endpoint: { custom: true, includesV1: true, reachableFrom: "local" }, modelId: { notes: "Any ID." },
    apiKey: { method: "env_reference", variable: "ROUTEDOCK_API_KEY", notes: "The file names the variable; the value stays in the environment." },
    files: [{ format: "toml", path: home(".grok/config.toml"), scope: "user" }],
    docs: [{ label: "Settings", url: "https://docs.grok.com/build/settings", checkedAt: CHECKED }], installUrl: "https://docs.grok.com/build",
    limitations: ["The documentation does not say whether requests go straight from your computer, so a local address is unconfirmed.", "It may still ask you to sign in to a vendor account."],
    testedVersions: [], requires: { streaming: true, tools: "required" },
  },
  generate(i) {
    const path = where(i, this.manifest);
    const content = toToml({
      models: { default: i.connectionId },
      model: {
        [i.connectionId]: {
          model: i.model.id, name: clean(i.model.name), base_url: i.baseUrl, env_key: i.keyVariable, api_backend: i.format,
          ...(i.model.contextWindow ? { context_window: i.model.contextWindow } : {}),
        },
      },
    });
    return {
      files: [file({ path, language: "toml", mode: "merge", content })], environment: envList(i), fields: [],
      steps: [mergeStep(path, "these sections"), setKeyStep(i)],
      verify: [
        { title: "Check that the model is listed", body: "It should appear by its display name.", command: "grok models" },
        { title: "Send one message", body: "The first request appears on this page.", command: `grok -m ${i.connectionId} -p "${say}"` },
      ],
    };
  },
};

export const grokDesktop: HarnessAdapter = {
  manifest: {
    id: "grok-build-desktop", name: "Grok Build desktop", formerNames: ["Cursor"], kind: "coding", summary: "Code editor with agents. Named Cursor until November 2026.",
    lifecycle: "active", statusNote: "Its key page does not document a custom address. Staff have described one on the forum, but it is not confirmed since the rename.", support: "limited",
    platforms: DESKTOP, configMethod: "ui", apiFormats: ["chat_completions"], endpoint: { custom: true, includesV1: true, reachableFrom: "public_https" }, modelId: { notes: "Added by hand in the model settings." },
    apiKey: { method: "ui", variable: null, notes: "The key is entered in the app and sent to the vendor's servers with every request." }, files: [],
    docs: [{ label: "API keys", url: "https://docs.grok.com/build/agents-window/help/models-and-usage/api-keys", checkedAt: CHECKED }], installUrl: "https://docs.grok.com/build",
    limitations: ["Needs a public HTTPS address. localhost and private networks do not work.", "While the custom address is on, it may also affect built-in models.", "The Grok Build CLI is a better choice: it has a documented configuration file."],
    testedVersions: [], requires: { streaming: true, tools: "required" },
  },
  generate: (i) => ({
    files: [], environment: [], fields: [{ label: "Override OpenAI Base URL", value: i.baseUrl }, { label: "Custom model", value: i.model.id }],
    steps: [
      { title: "Open Settings, then Models", body: "Add the model name above as a custom model." },
      { title: "Set the address", body: "Turn on \"Override OpenAI Base URL\" and enter the address. If this option is missing in your version, a custom address is not available." },
      { title: "Paste the key", body: "Enter it as the OpenAI API key. The vendor's servers receive this key." },
    ],
    verify: [{ title: "Send a message", body: "Choose the custom model and send a short message. The first request appears on this page." }],
  }),
};

export const devinDesktop: HarnessAdapter = {
  manifest: {
    id: "devin-desktop", name: "Devin Desktop", formerNames: ["Windsurf"], kind: "coding", summary: "Code editor with agents. Named Windsurf until June 2026.",
    lifecycle: "active", statusNote: "Its documentation describes no custom endpoint. Only a separately licensed air-gapped edition has one.", support: "unsupported", platforms: DESKTOP, configMethod: "none", apiFormats: [],
    endpoint: { custom: false, includesV1: false, reachableFrom: "local" }, modelId: { notes: "Vendor-hosted models only." }, apiKey: { method: "none", variable: null, notes: "Not available." }, files: [],
    docs: [{ label: "Desktop FAQ", url: "https://docs.devin.ai/desktop/devin-desktop-faq", checkedAt: CHECKED }], installUrl: null, limitations: ["No custom endpoint."], testedVersions: [], requires: { streaming: true, tools: "required" },
  },
};
export const rooCode: HarnessAdapter = {
  manifest: {
    id: "roo-code", name: "Roo Code", formerNames: [], kind: "coding", summary: "Coding agent for VS Code.",
    lifecycle: "discontinued", statusNote: "The extension was shut down on 15 May 2026 and its repository is archived.", support: "unsupported", platforms: ["VS Code"], configMethod: "none", apiFormats: [],
    endpoint: { custom: false, includesV1: false, reachableFrom: "local" }, modelId: { notes: "Not available." }, apiKey: { method: "none", variable: null, notes: "Not available." }, files: [],
    docs: [{ label: "Shutdown notice", url: "https://roocodeinc.github.io/Roo-Code/", checkedAt: CHECKED }], installUrl: null, limitations: ["Discontinued."], testedVersions: [], requires: { streaming: true, tools: "required" },
  },
};
