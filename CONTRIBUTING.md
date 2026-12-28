# Contributing

Thank you for helping. Small, focused changes are the easiest to review. For a larger one, open an issue first so that we can agree on the approach.

## Set up

You need Node.js 24 and PostgreSQL 16 or newer.

```bash
npm i
```

```bash
npm run setup
```

```bash
npm run db:start
```

```bash
npm run db:generate
```

```bash
npm run db:migrate
```

```bash
npm run dev
```

The web application runs on port 3100, the server on 4100 and the development database on 54329.

## Make the npm package

`npm run pack:npm` builds the app and puts it in `dist/routedock-<version>.tgz`, without the source code. The package contains everything it needs, so npm downloads nothing else. Before a release, install that file, start RouteDock with it, and only then publish it.

## Check your change

| Command | Checks | Needs |
|---|---|---|
| `npm run lint`, `npm run typecheck` | Code rules and types | |
| `npm run test:unit` | Adapters, generators, prices, encryption | |
| `npm run test:integration` | API, gateway and sync against mock providers | Database |
| `npm run test:e2e` | Main journeys and accessibility in a browser | Database, `npm run build` first |
| `npm run catalog:check` | Reviewed model data | |

The integration tests erase the database `routedock_test` and the browser tests erase `routedock_e2e`. Neither touches your development data. No test needs a provider account.

Two optional tests use real services. `ROUTEDOCK_LIVE_OLLAMA_MODEL=<model> npm run test:live` uses your own Ollama server and costs nothing.

## Rules that matter most

1. **Never invent data.** A price, limit or capability needs a source. If there is none, leave it out, and the application shows "Unknown".
2. **Never put a secret in generated output, logs or errors.** The input of a harness generator has no field for one. Keep it that way.
3. **Never write to a user's computer.**
4. **Do not make a test weaker to make it pass.**
5. **Say what is not supported.** A clear limit is better than a setup that fails later.

A lint rule enforces the boundaries between packages. They are listed in [Architecture](docs/ARCHITECTURE.md#dependency-rules).

## Correct model data

Reviewed entries are in `catalog/providers/<provider>.yaml`. Each value needs `source`, an address on the provider's own site, and `verified_at`, the date on which you read it. Copying from another catalog does not count as a check.

## Report a harness result

This is one of the most useful contributions. Set up a harness with the generated configuration, send a message that uses a tool, and open a "Harness result" issue with the exact version. When it works, add the version to `testedVersions` in the harness's manifest in `packages/harnesses/src`.

## Add a harness

Add an adapter in `packages/harnesses/src` with its manifest and its `generate` function, and register it. Link the official documentation for every claim, with the date. Build files with the JSON, YAML and TOML helpers, not by joining strings. The shared tests then check that the files parse, that no secret can appear, and that hostile model names do no harm.

## Add a provider

The catalog and the gateway are separate, so a provider can appear in the catalog first. See [Provider adapters](docs/PROVIDER_ADAPTERS.md). A gateway adapter must pass the shared contract tests, including a conversation with several tool calls, and needs a matching mock in `packages/mock-providers` that is as strict as the real API.

## Pull requests

Describe what changes and why, and add a test for new behaviour. By contributing you agree that your work is released under the MIT License. Everyone is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
