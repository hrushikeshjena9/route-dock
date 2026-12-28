# Changelog

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

First version.

### Changed

- The project is now called RouteDock. It was ModelDock. Settings with the old `MODELDOCK_` names, saved data and old API keys keep working.

### Fixed

- Playground: a model added right before sending is no longer left out.
- Ctrl+C now waits until RouteDock has stopped, so that it can be started again at once.

### Added

- Model catalog for twelve providers with a source and date for every value, search, filters, favourites, price history and a review queue for suspicious changes.
- Comparison of up to four models with a cost estimate.
- Provider accounts with encrypted keys, connection tests, default accounts and an account per model.
- Gateway with `/v1/chat/completions` for OpenAI, Anthropic, Google Gemini, DeepSeek, Groq and Ollama, and with `/v1/messages` and `/v1/responses` passed through unchanged.
- API keys with allowed models, request limits, monthly budgets and expiry.
- Harness Hub with eighteen harnesses and frameworks, compatibility checks and generated configuration.
- Playground, usage and cost overview, provider status, invitations and an in-app guide.
- npm package: `npm i -g routedock` installs it, and `routedock start` starts it with its own database. `routedock help` shows the other commands.
- In the source code, `npm i` and `npm start` do the same.
- Website that shows how to use RouteDock: `npm run site`.

### Known limits

- The gateway has been tested with a real Ollama server but not with paid providers, and no generated configuration has been run in its real harness.
- Claude Code works with Claude models only, and Codex with OpenAI models only.
- Tool results can contain text only. An image in a tool result is refused with an explanation.
- Zed needs a known context window, so models without one cannot be set up for it.
- Request limits are counted separately in each server process.
