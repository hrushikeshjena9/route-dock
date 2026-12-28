// What the website contains: how to use RouteDock, and nothing about how it is made.
// Every page comes from a file of the project, so the site cannot say something else than the project does.
import { DOCS } from "../apps/web/src/content/docs.ts";
import { COMMANDS as CLI } from "../scripts/commands.mjs";

/** Used in the page heads and the copyright line. "publisher" and "keywords" are data for search engines and are not shown on the page. */
export const SITE = {
  name: "RouteDock",
  author: "Hrushikesh Jena",
  publisher: "Elemnexus",
  title: "RouteDock: AI models and one gateway for coding tools",
  description: "Compare AI models and prices, connect your own API keys, and use them in Claude Code, Codex, OpenCode, Zed and more. Free, open source and self-hosted.",
  keywords: ["RouteDock", "Elemnexus", "Hrushikesh Jena", "self-hosted AI gateway", "LLM gateway", "OpenAI-compatible API", "compare AI models", "LLM price comparison", "AI coding tools", "Ollama", "open source"],
};

/** A page of the guide inside the application. Its links lead to screens of the application, so here only their words stay. */
const guide = (slug, title, summary, heading, description) => {
  const d = DOCS.find((x) => x.slug === slug);
  if (!d) throw new Error(`apps/web/src/content/docs.ts has no page "${slug}".`);
  const body = d.body.replaceAll("{{GATEWAY_URL}}", "http://localhost:4100").replaceAll("{{PUBLIC_URL}}", "http://localhost:3100").replace(/\[([^\]]+)\]\(\/[^)]*\)/g, "$1");
  return { slug, title, summary, heading, description, markdown: `# ${title}\n${body}` };
};

// "heading" and "description" are what a search engine shows for the page.
export const GROUPS = [
  { title: "Use RouteDock", pages: [
    guide("start", "Getting started", "From installing it to a connected coding tool.",
      "Getting started with RouteDock", "Install RouteDock with npm, start it, connect an AI provider, choose a model and connect your coding tool. From nothing to your first request."),
    guide("providers", "Providers and accounts", "Add your keys or Ollama, and see what each status means.",
      "Connect AI providers and Ollama | RouteDock", "Connect OpenAI, Anthropic, Google Gemini, DeepSeek, Groq or a local Ollama server to RouteDock with your own API keys, and use several accounts."),
    guide("models", "Models and prices", "Read prices and limits, and know which values are confirmed.",
      "Compare AI model prices and limits | RouteDock", "How RouteDock shows AI model prices, context windows and capabilities, where each value comes from, and what verified, community and unknown mean."),
    guide("harnesses", "Connect your tools", "Which tools work with which models, and what to do when nothing arrives.",
      "Connect Claude Code, Codex and OpenCode | RouteDock", "Connect coding tools and agent frameworks to your AI models: supported API formats, support levels, separate keys, and what to check when nothing arrives."),
    guide("api", "Gateway API", "Use the gateway from your own programs.",
      "OpenAI-compatible gateway API | RouteDock", "Send Chat Completions, Messages and Responses requests through one self-hosted gateway. Routes, model names, a Python example, errors and limits."),
    guide("security", "Security and privacy", "What is stored, what is not, and how to stay safe.",
      "Security and privacy | RouteDock", "How RouteDock protects your provider API keys, what it stores and never stores, which servers it contacts, and how to run it safely."),
  ] },
  { title: "Run RouteDock", pages: [
    { slug: "commands", title: "Commands", summary: "Install, start, stop, and a few commands for later.", generated: "commands",
      heading: "Commands to install and start RouteDock", description: "Install RouteDock with npm i -g routedock and start it with routedock start. Stop it, update models and prices, and change the master key." },
    { slug: "support", title: "What is supported", summary: "Providers and tools, and what has not been confirmed yet.", file: "README.md", sections: ["Support", "Status: 0.1, early"], without: ["The reasons and sources are in", " [Reports are welcome](CONTRIBUTING.md#report-a-harness-result)."],
      heading: "Supported AI providers and coding tools | RouteDock", description: "Every AI provider, coding tool and agent framework that RouteDock supports, at which level, and an honest list of what has not been confirmed yet." },
    { slug: "self-hosting", title: "Settings and backups", summary: "Settings, updates, backups, and opening it to a network.", file: "docs/SELF_HOSTING.md",
      heading: "Settings, updates and backups | RouteDock", description: "Run your own RouteDock: every setting, Ollama access, a reverse proxy with HTTPS, updates, backups, the master key, Docker and troubleshooting." },
  ] },
];

// Commands for people who use RouteDock. The ones for changing its code are in CONTRIBUTING.md.
const cli = (...names) => names.map((n) => [`routedock ${n}`, CLI[n]]);
export const COMMANDS = [
  { title: "Install", rows: [["npm i -g routedock", "Installs RouteDock. Run it again to get the newest version."]] },
  { title: "Every day", rows: cli("start", "stop") },
  { title: "Now and then", rows: cli("sync", "rotate-keys", "version", "help") },
];
