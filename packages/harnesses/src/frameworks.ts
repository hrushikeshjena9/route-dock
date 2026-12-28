import type { HarnessAdapter, HarnessManifest, ReadyInput } from "./types";
import { clean, envList, everywhere, file, has, literal, pyBool, pyLiteral, setKeyStep, toYaml } from "./write";

const CHECKED = "2026-12-26";
const vision = (i: ReadyInput) => has(i, "vision") || i.model.inputModalities.includes("image");

function manifest(m: Pick<HarnessManifest, "id" | "name" | "summary" | "docs" | "limitations" | "platforms"> & Partial<HarnessManifest>, filename: string): HarnessManifest {
  return {
    formerNames: [], kind: "framework", lifecycle: "active", statusNote: null, support: "full", configMethod: "code", apiFormats: ["chat_completions"],
    endpoint: { custom: true, includesV1: true, reachableFrom: "local" }, modelId: { notes: "Any ID, sent as it is." },
    apiKey: { method: "env_reference", variable: "ROUTEDOCK_API_KEY", notes: "The code reads it from the environment." },
    files: [{ format: filename.endsWith(".ts") ? "ts" : filename.endsWith(".yaml") ? "yaml" : "py", path: everywhere(filename), scope: "project" }],
    installUrl: null, testedVersions: [], requires: { streaming: false, tools: "optional" }, ...m,
  };
}
const setup = (i: ReadyInput, f: Parameters<typeof file>[0], install: string, run: string, after = "It prints a short answer, and the first request appears on this page.") => ({
  files: [file(f)], environment: envList(i), fields: [],
  steps: [
    { title: "Install the packages", body: "Use a virtual environment or your project folder.", command: install },
    { title: `Save ${f.path}`, body: "It reads the key from the environment, so it holds no secret and can be committed." },
    setKeyStep(i),
  ],
  verify: [{ title: "Run it", body: after, command: run }],
});
const key = (i: ReadyInput) => `os.environ[${pyLiteral(i.keyVariable)}]`;

export const langchain: HarnessAdapter = {
  manifest: manifest({
    id: "langchain", name: "LangChain", summary: "Framework for building applications and agents. Python setup.", platforms: ["Python 3.11+"],
    docs: [{ label: "ChatOpenAI", url: "https://docs.langchain.com/oss/python/integrations/chat/openai", checkedAt: CHECKED }],
    limitations: ["ChatOpenAI drops reasoning data, so steps with tools rely on RouteDock's reasoning cache."],
  }, "routedock_langchain.py"),
  generate: (i) => setup(i, {
    path: "routedock_langchain.py", language: "python", content: `import os

from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    model=${pyLiteral(i.model.id)},
    base_url=${pyLiteral(i.baseUrl)},
    api_key=${key(i)},
    # Without this, some model names are sent to a different API.
    use_responses_api=False,
    stream_usage=True,
)

if __name__ == "__main__":
    print(llm.invoke("Reply with one short sentence.").content)
`,
  }, "pip install langchain-openai", "python routedock_langchain.py"),
};

export const llamaindex: HarnessAdapter = {
  manifest: manifest({
    id: "llamaindex", name: "LlamaIndex", summary: "Framework for working with your own data. Python only.", platforms: ["Python 3.11+"],
    docs: [{ label: "OpenAILike source", url: "https://github.com/run-llama/llama_index/tree/main/llama-index-integrations/llms/llama-index-llms-openai-like", checkedAt: CHECKED }],
    limitations: ["The TypeScript version is archived.", "It sends temperature 0.1 by default. The gateway leaves it out for models that refuse it."],
  }, "routedock_llamaindex.py"),
  check: (i) => (i.model.contextWindow === null ? [{ level: "warning", check: "context", title: "Enter the context window yourself", detail: "It is unknown, so the generated code leaves a marked line. LlamaIndex otherwise assumes 3,900 tokens." }] : []),
  generate: (i) => setup(i, {
    path: "routedock_llamaindex.py", language: "python", content: `import os

from llama_index.llms.openai_like import OpenAILike

llm = OpenAILike(
    model=${pyLiteral(i.model.id)},
    api_base=${pyLiteral(i.baseUrl)},
    api_key=${key(i)},
    is_chat_model=True,
    is_function_calling_model=${pyBool(has(i, "tools"))},
${i.model.contextWindow ? `    context_window=${i.model.contextWindow},` : "    # TODO: the context window is unknown. Look it up and set it, or 3,900 tokens are assumed.\n    # context_window=...,"}
)

if __name__ == "__main__":
    print(llm.complete("Reply with one short sentence."))
`,
  }, "pip install llama-index-llms-openai-like", "python routedock_llamaindex.py"),
};

export const crewai: HarnessAdapter = {
  manifest: manifest({
    id: "crewai", name: "CrewAI", summary: "Framework for teams of agents.", platforms: ["Python 3.10 to 3.13"],
    modelId: { prefix: "openai/", notes: "Exactly one openai/ prefix is removed before sending, so it is always added." },
    docs: [{ label: "LLMs", url: "https://docs.crewai.com/en/concepts/llms", checkedAt: CHECKED }], limitations: ["CrewAI assumes a default context window for models it does not know."],
  }, "routedock_crewai.py"),
  generate: (i) => setup(i, {
    path: "routedock_crewai.py", language: "python", content: `import os

from crewai import LLM

llm = LLM(
    # CrewAI removes the first "openai/" before sending the request.
    model=${pyLiteral(`openai/${i.model.id}`)},
    custom_openai=True,
    base_url=${pyLiteral(i.baseUrl)},
    api_key=${key(i)},
)

if __name__ == "__main__":
    print(llm.call("Reply with one short sentence."))
`,
  }, "pip install crewai", "python routedock_crewai.py"),
};

export const vercelAi: HarnessAdapter = {
  manifest: manifest({
    id: "vercel-ai-sdk", name: "Vercel AI SDK", summary: "TypeScript toolkit for AI applications.", platforms: ["Node.js 22+"],
    docs: [{ label: "OpenAI-compatible providers", url: "https://ai-sdk.dev/providers/openai-compatible-providers", checkedAt: CHECKED }],
    limitations: ["The @ai-sdk/openai package is not used, because it calls a different API by default."],
  }, "routedock.mts"),
  generate: (i) => setup(i, {
    path: "routedock.mts", language: "typescript", content: `import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";

export const routedock = createOpenAICompatible({
  name: ${literal(i.connectionId)},
  baseURL: ${literal(i.baseUrl)},
  apiKey: process.env[${literal(i.keyVariable)}],
  includeUsage: true,
  supportsStructuredOutputs: ${has(i, "structured_output")},
});

const { text } = await generateText({
  model: routedock(${literal(i.model.id)}),
  prompt: "Reply with one short sentence.",
});
console.log(text);
`,
  }, "npm i ai @ai-sdk/openai-compatible tsx", "npx tsx routedock.mts"),
};

export const litellm: HarnessAdapter = {
  manifest: manifest({
    id: "litellm", name: "LiteLLM", summary: "Python library and proxy for many providers. Proxy setup.", platforms: ["Python 3.10 to 3.15"], configMethod: "file",
    modelId: { prefix: "openai/", notes: "The first openai/ prefix is removed before sending, so it is always added." },
    docs: [{ label: "OpenAI-compatible endpoints", url: "https://docs.litellm.ai/docs/providers/openai_compatible", checkedAt: CHECKED }],
    limitations: ["Releases 1.82.7, 1.82.8 and 1.107.0 were compromised. The install command excludes them. Pin the version you have reviewed."],
  }, "litellm_config.yaml"),
  generate: (i) => setup(i, {
    path: "litellm_config.yaml", language: "yaml", content: toYaml({
      model_list: [{
        model_name: clean(i.model.providerModelId),
        litellm_params: { model: `openai/${i.model.id}`, api_base: i.baseUrl, api_key: `os.environ/${i.keyVariable}` }, model_info: { mode: "chat" },
      }],
    }),
  }, i.platform === "windows" ? "pip install \"litellm[proxy]!=1.82.7,!=1.82.8,!=1.107.0\"" : "pip install 'litellm[proxy]!=1.82.7,!=1.82.8,!=1.107.0'", "litellm --config litellm_config.yaml",
    "This starts the proxy. Send it a request from your application, and the first request appears on this page."),
};

export const agentFramework: HarnessAdapter = {
  manifest: manifest({
    id: "microsoft-agent-framework", name: "Microsoft Agent Framework", summary: "Microsoft's agent framework and the successor to AutoGen. Python setup.", platforms: ["Python 3.11+"],
    docs: [{ label: "OpenAI provider", url: "https://learn.microsoft.com/en-us/agent-framework/agents/providers/openai", checkedAt: CHECKED }],
    limitations: ["The similarly named OpenAIChatClient class uses a different API and is not used here."],
  }, "routedock_agent.py"),
  generate: (i) => setup(i, {
    path: "routedock_agent.py", language: "python", content: `import asyncio
import os

from agent_framework import Agent
from agent_framework.openai import OpenAIChatCompletionClient

client = OpenAIChatCompletionClient(
    model=${pyLiteral(i.model.id)},
    base_url=${pyLiteral(i.baseUrl)},
    api_key=${key(i)},
)

if __name__ == "__main__":
    agent = Agent(client=client, instructions="You are helpful.")
    print(asyncio.run(agent.run("Reply with one short sentence.")))
`,
  }, "pip install agent-framework-openai", "python routedock_agent.py"),
};

export const autogen: HarnessAdapter = {
  manifest: manifest({
    id: "autogen", name: "AutoGen", summary: "Microsoft's earlier agent framework.", platforms: ["Python 3.10+"], lifecycle: "legacy", support: "legacy",
    statusNote: "The repository is archived and gets no security fixes. Microsoft recommends the Agent Framework for new work.",
    docs: [{ label: "Repository", url: "https://github.com/microsoft/autogen", checkedAt: CHECKED }], limitations: ["No security fixes. Use Microsoft Agent Framework for new projects."],
  }, "routedock_autogen.py"),
  generate: (i) => setup(i, {
    path: "routedock_autogen.py", language: "python", content: `import asyncio
import os

from autogen_core.models import UserMessage
from autogen_ext.models.openai import OpenAIChatCompletionClient

client = OpenAIChatCompletionClient(
    model=${pyLiteral(i.model.id)},
    base_url=${pyLiteral(i.baseUrl)},
    api_key=${key(i)},
    # AutoGen needs this for models it does not know. False means unsupported or not confirmed.
    model_info={
        "vision": ${pyBool(vision(i))},
        "function_calling": ${pyBool(has(i, "tools"))},
        "json_output": ${pyBool(has(i, "structured_output"))},
        "structured_output": ${pyBool(has(i, "structured_output"))},
        "family": "unknown",
    },
)

if __name__ == "__main__":
    message = UserMessage(content="Reply with one short sentence.", source="user")
    print(asyncio.run(client.create([message])).content)
`,
  }, "pip install \"autogen-ext[openai]\" autogen-agentchat", "python routedock_autogen.py"),
};
