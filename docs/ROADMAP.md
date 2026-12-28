# Roadmap

Status: phases 1 to 9 are built. Phase 10, the release, still needs the decisions and checks in sections 1 and 5.

## 1. Decisions

The recommendations were accepted on 2026-12-26 and are built this way. Questions 5 and 6 come back before publishing.

| # | Question | Recommendation | Needed by |
|---|---|---|---|
| 1 | Add `/v1/messages` and `/v1/responses` to the gateway? The brief asked only for `/v1/chat/completions`, which cannot serve Claude Code or Codex | **Yes,** as pass-through routes | Phase 2 |
| 2 | Accept the changed harness list? Roo Code has shut down, Devin Desktop (Windsurf) has no custom endpoint, and Cursor's desktop app is limited | **Yes.** Show them honestly, and add the Grok Build terminal tool and Microsoft Agent Framework | Phase 6 |
| 3 | Limit Claude Code to Claude models? Anthropic does not support others through a gateway | **Yes** | Phase 6 |
| 4 | Install Postgres on this Mac with Homebrew? Neither Postgres nor Docker is installed, and with 8 GB of memory Docker would be tight | **Yes, Homebrew.** Check the Docker setup in CI | Phase 2 |
| 5 | Keep the name "RouteDock"? It is already used by npm and PyPI packages and several GitHub projects, some in the same field | **Keep it as a working title.** Choose a final name before publishing | Phase 10 |
| 6 | Use OpenRouter's catalog? Its terms restrict automated copying and competing services | **Each instance reads the documented API for itself;** no copy in the repository. Ask OpenRouter or a lawyer before any public hosted version | Phase 4 |
| 7 | Gemini: `generateContent` or the newer Interactions API? | **`generateContent`,** reviewed before 1.0 | Phase 7 |

Cerebras and Together also have terms about competitive use, and the terms of Fireworks, xAI and Mistral have not been reviewed. Question 6 applies to them as well.

## 2. Priorities

| Priority | Scope |
|---|---|
| **Must** | Registry with provenance; search, filters, model pages, comparison; encrypted accounts; gateway for six providers with tool calling and streaming; Claude Code, Codex, OpenCode and Zed; compatibility checks; API keys; tests |
| **Should** | Remaining harnesses and frameworks; playground comparison; review queue; usage and cost |
| **Could** | Metrics endpoint; Redis; price history charts. Not built |
| **Later** | Section 6 |

If time runs short, harnesses are removed from the bottom of the list. Correctness of the ones that remain is not reduced.

## 3. Phases

These follow the brief, with one change. **A small real sync moves into Phase 2,** because the interface in Phase 3 must not be built on invented data. It covers models.dev and the public Cerebras endpoint.

| Phase | Result | Done when |
|---|---|---|
| **1. Research and specification** | These eight documents | You approve them |
| **2. Architecture and database** | Workspace, schema, migrations, authentication, crypto package, first sync, CI definition | A clean checkout passes its tests; real models are in the database; encryption tests pass; versions in ARCHITECTURE.md are confirmed to work together |
| **3. Design system and marketplace** | Components, themes, navigation, Models, model page, favourites, recently viewed | Every filter and sort works on real data; keyboard and mobile checks pass; no model identifiers in the web source |
| **4. Registry and discovery** | Twelve catalog adapters, reviewed entries, scheduled sync, review queue, availability | Every adapter passes fixtures; price conversion tests pass for each unit; suspicious changes are queued |
| **5. Provider connections** | Accounts, tests, defaults, assignment, deletion | The secret canary and cross-user tests pass; SSRF tests pass |
| **6. Harness framework** | Adapters, compatibility engine, guided flow | Every generated file parses; all checks have tests; hostile input tests pass |
| **7. Gateway** | Three routes, six inference adapters, API keys, usage | The contract suite passes for each adapter, including multi-step tool calls; cancellation and mid-stream failure tests pass |
| **8. Playground and comparison** | Playground, Compare, cost calculator, live harness check | Two to four models stream side by side; "Full" harnesses have been run by hand and their versions recorded. **Open:** no harness has been run yet |
| **9. Analytics, security and testing** | Overview, usage, audit log, end-to-end suite, security review | Every security test in SECURITY.md passes; no critical findings remain open |
| **10. Release** | Docker images, documentation, community files | A new user can install it from the README alone; images are signed; you approve publishing |

Phase 6 before Phase 7 follows the brief. Generated configuration cannot be tested with real harnesses until the gateway exists, so harnesses stay marked "Not tested yet" until Phase 8.

Each phase ends with a short report: what works, what was tested, and what does not work.

### What needs you

| Item | For |
|---|---|
| Approval to install Postgres | Phase 2 |
| Your own provider keys, entered by you, with a small spending limit | Optional live tests in Phases 7 and 8. Without them, adapters are tested only against mocks, and the documentation will say so |
| Installing or signing in to harnesses | Hands-on tests in Phase 8 |
| A GitHub repository, final name and release approval | CI runs and Phase 10 |

## 4. Technical risks

| Risk | Likelihood | Impact | Response |
|---|---|---|---|
| Reasoning state is lost and multi-step tool use fails | High without a design | High | Extension field, server cache, strict mock providers, contract tests |
| Provider or harness changes its API | High | Medium | Dated manifests, isolated adapters, link checks, visible "last checked" date |
| Wrong prices or units | Medium | High | Four different units, each with a hand-checked test; review of large changes |
| A harness is discontinued or renamed | High; six of the sixteen requested have shut down, been archived, lost maintenance, been renamed or are changing owner | Medium | Lifecycle field, clear labels |
| Credential leak | Low | Very high | [SECURITY.md](SECURITY.md) |
| Compromised dependency | Medium | Very high | Few dependencies, no provider SDKs, delayed updates, locked installs |
| Mocks differ from real providers | High | Medium | Mocks written from documentation, opt-in live tests, **[confirm]** list |
| New major versions do not work together: TypeScript 7, Prisma 7 and 8, Better Auth | Medium | Medium | Checked first in Phase 2, with older versions as the fallback |
| Catalog terms of use | Unknown | Medium | Question 6 |
| Scope is large | High | High | Phases that each leave something usable; the priorities above |

## 5. Not yet verified

- No generated configuration has been run in a real harness.
- No request has been sent to a provider with a key. Only Ollama has been tested for real: plain answers, streaming and a tool call with its result.
- The Docker setup has not been built or started.
- The reviewed entries in `catalog/` were written from the providers' pages on 2026-12-26 and need a second person's check.
- Aider: whether the address should include `/v1`.
- Grok Build: whether the desktop override still exists, and whether the terminal tool can use a local address.
- Codex: the model catalog format for models it does not know.
- Items marked **[confirm]** in [PROVIDER_ADAPTERS.md](PROVIDER_ADAPTERS.md).
- Together AI: whether its catalog endpoint lists every serverless model.
- Mistral: how usage is requested in streams, where its documentation and specification disagree.

## 6. After v1

**1.1**

- Gateway support for OpenRouter, then Mistral, Together AI, Fireworks AI, Cerebras and xAI.
- Codex with models from other providers, by translating `/v1/responses`.

**Later, in no fixed order**

- Embeddings, image and audio endpoints.
- Teams with shared provider accounts.
- Optional fallback rules that the user defines.
- A local command-line helper that applies configuration after showing the change and asking for approval.
- A plugin interface for third-party adapters. This needs its own security design, because a plugin would run beside credentials.
