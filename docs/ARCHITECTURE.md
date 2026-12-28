# Architecture

Status: describes version 0.1. Package versions were read from the npm registry on 2026-12-26.

## 1. Overview

```
 Browser ----------> Web (Next.js) ----/api----> Server (Fastify)
                                                   |  control plane   /api
 Harness ------------------------------/v1-------> |  gateway         /v1
                                                   |  worker          sync, health checks
                                                   |
                          +------------------------+----------------+
                          v                                         v
                     PostgreSQL                         Provider APIs
```

Two processes: a web application and one server. The server has three roles in one codebase, chosen by `ROUTEDOCK_ROLE` (`all`, `api`, `gateway`, `worker`). A self-hoster runs `all`. A larger installation can run the gateway separately, so a slow dashboard query cannot affect model traffic.

**Harnesses connect to the server directly,** not through Next.js. This keeps a web framework out of the streaming path.

**The browser talks only to the web origin,** which forwards `/api`. Cookies stay same-origin and CORS stays off. The forwarding is a route handler that reads the server's address at run time, so one image works for every address.

## 2. Repository layout

```
apps/
  web/             Next.js interface
  server/          Fastify: control plane, gateway, worker
packages/
  contracts/       Zod schemas and types shared by web and server
  core/            Canonical format, stream events, errors, cost calculation
  providers/       Catalog and inference adapters
  harnesses/       Harness adapters and the compatibility engine
  registry/        Sync, normalisation, review rules
  db/              Prisma schema, migrations, client
  crypto/          Encryption, key hashing, redaction
  mock-providers/  Test servers for each wire format
catalog/           Reviewed model metadata (YAML)
docs/
npm/               Makes the npm package with the routedock command
website/           Builds the website with the guides for users
```

npm workspaces are enough at this size, so no extra monorepo tool is added.

### Dependency rules

| Package | May import | Must not import |
|---|---|---|
| `contracts` | Nothing internal | |
| `core` | `contracts` | `db`, `providers` |
| `providers` | `core`, `contracts` | `db`, `harnesses`, `crypto` |
| `harnesses` | `contracts` | `db`, `providers`, `crypto` |
| `web` | `contracts` | Everything else |

A lint rule enforces these. Two of them matter for security: `harnesses` cannot reach `crypto`, so a generator has no way to obtain a secret, and `web` cannot import server code. The rule also rejects model names in `apps/web`.

## 3. Technology

| Area | Choice | Notes |
|---|---|---|
| Web | Next.js 16.5, React 19.3, Tailwind 4.3, shadcn/ui | shadcn components are copied in and owned by the repository |
| Server | Node 24, Fastify 5.12 | |
| Validation | Zod 4.6 | One schema for validation, types and OpenAPI |
| Database | PostgreSQL, Prisma 7.10 | See below |
| Sessions | Better Auth 1.7 | See [SECURITY.md](SECURITY.md) |
| Tests | Vitest 5.1, Playwright 1.66 | |
| Language | TypeScript 6.0 | Version 7 was current, but the lint tools did not support it yet |

**Prisma is pinned to 7.10.** The `prisma` package is already at 8.0.1, but `@prisma/client` is still at 7.10.1. Version 8 is a restructured release with new package names. Mixing the two would be fragile, so both stay on 7.10 until version 8 has settled.

**No provider SDKs.** Adapters use `fetch` and a small SSE parser. The gateway needs exact control over bytes and streaming, and six SDKs would add many dependencies to a process that holds credentials.

**No Redis.** Rate-limit counters and short caches are kept in memory. With several server processes, request limits therefore apply to each process. Budgets are counted in the database and apply to all. Redis can be added when someone needs shared limits.

**No job queue.** A worker wakes every minute, looks at when each job last ran, and takes a lease in the database, so only one process runs a job. A lease ends by itself if the process dies.

## 4. Gateway request flow

### Translated route: `/v1/chat/completions`

1. Authenticate the key. Check expiry, limits and allowed models.
2. Resolve the model and the provider account.
3. Validate the body and convert it to the canonical format.
4. Load reasoning state if the conversation needs it.
5. `buildRequest` (pure function), then decrypt the credential and send.
6. Parse the provider's stream into canonical events, then write them as Chat Completions chunks.
7. After the response ends, write `RequestLog` and `UsageRecord`, and store new reasoning state.

### Pass-through routes: `/v1/messages`, `/v1/responses`

Steps 1 and 2 are the same. Then the credential is replaced and bytes are forwarded in both directions. An observer reads usage from the stream without changing it.

### Rules for both

- **Backpressure:** the server reads from the provider only as fast as the client accepts data.
- **Cancellation:** a client disconnect cancels the provider request.
- **Failure of the log:** if usage cannot be written, the user's answer is still delivered and the failure is logged.
- **Shutdown:** the server stops accepting requests and gives open streams 30 seconds.

## 5. Data model

IDs are UUIDv7. Every table has `createdAt` and `updatedAt`.

### From the brief

| Table | Main columns | Notes |
|---|---|---|
| `User` | `email`, `name`, `role` | |
| `Provider` | `id` (slug), `name`, `docsUrl`, `statusUrl`, `gatewaySupport` | Synced from code |
| `ProviderAccount` | `userId`, `providerId`, `label`, `ciphertext`, `nonce`, `authTag`, `keyVersion`, `lastFour`, `baseUrl`, `isDefault`, `status`, `lastCheckedAt` | One default per user and provider, enforced by a partial unique index |
| `Model` | `providerId`, `providerModelId`, `familyId`, `name`, `description`, `contextWindow`, `servingContextLength`, `maxOutputTokens`, `inputModalities`, `outputModalities`, `openWeights`, `lifecycle`, `retiresAt`, `provenance` | Unique on `(providerId, providerModelId)` |
| `ModelPricing` | `modelId`, `component`, `amountUsd`, `unit`, `conditions`, `effectiveFrom`, `effectiveTo`, `source`, `sourceUrl`, `verifiedAt` | See [MODEL_REGISTRY.md](MODEL_REGISTRY.md), section 4 |
| `ModelCapability` | `modelId`, `capability`, `support`, `details`, `source`, `sourceUrl`, `verifiedAt` | |
| `Harness` | `id` (slug), `name`, `kind`, `lifecycle` | Synced from code |
| `HarnessAdapter` | `harnessId`, `version`, `supportLevel`, `manifest`, `docsCheckedAt`, `testedVersions` | Synced from code |
| `HarnessConnection` | `userId`, `harnessId`, `modelId`, `providerAccountId`, `apiKeyId`, `mode`, `platform`, `status`, `firstRequestAt` | Generated files are not stored; they can be generated again |
| `APIKey` | `userId`, `name`, `prefix`, `digest`, `allowedModels`, `requestsPerMinute`, `monthlyBudgetUsd`, `expiresAt`, `revokedAt`, `lastUsedAt` | |
| `Favorite` | `userId`, `modelId` | |
| `UsageRecord` | `userId`, `day`, `modelId`, `apiKeyId`, `requests`, token columns, `estimatedCostUsd`, `unpricedRequests` | Daily totals, kept after logs expire |
| `RequestLog` | `userId`, `apiKeyId`, `modelId`, `route`, `status`, `errorCode`, `latencyMs`, `firstTokenMs`, token columns, `estimatedCostUsd` | No prompt or response columns |
| `HealthCheck` | `providerId`, `providerAccountId`, `kind`, `result`, `latencyMs`, `checkedAt` | |

`provenance` on `Model` is a JSON map from field name to source, URL and date. Prices and capabilities have their own rows because they are filtered and have a history. The scalar fields do not need that.

### Added

| Table | Why |
|---|---|
| `Session`, `Account`, `Verification` | Required by Better Auth |
| `ModelFamily`, `ModelAlias` | The same model at several providers; retired names |
| `ModelAccountAssignment` | "Assign models to accounts" from the brief |
| `RecentModel` | "Recently viewed" from the brief |
| `ModelReview`, `SyncRun` | Review queue and sync history |
| `ReasoningState` | Encrypted, expires after 24 hours |
| `AuditLog` | Credential, key and administrator actions |
| `Invite` | Invitation links, stored as a hash |
| `AccountModel` | Which models a connected account lists |
| `Setting` | Instance settings, job times and leases |

`Model` also holds a copy of the current input and output price, because sorting and filtering by price need one indexed column.

### Indexes and retention

- Model search uses Postgres trigram indexes on name and identifier. A few thousand models do not need a search service.
- `RequestLog` and `HealthCheck` rows are removed after 30 days by default. `UsageRecord` stays.

## 6. Web application

- Pages load data in the browser through the control API. The web application has no database access.
- Filters, sorting and compared models live in the URL, so any view can be shared and survives a reload.
- Model data always comes from the API. A lint rule and a test check that no model identifier appears in `apps/web` source.

## 7. Configuration

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | |
| `ROUTEDOCK_MASTER_KEY` | Yes | Encryption root. 32 random bytes |
| `ROUTEDOCK_MASTER_KEY_PREVIOUS` | During rotation | |
| `ROUTEDOCK_PUBLIC_URL` | Yes | Address of the web interface |
| `ROUTEDOCK_GATEWAY_URL` | Yes | Address written into harness configuration, without `/v1` |
| `ROUTEDOCK_ROLE` | No, `all` | |
| `ROUTEDOCK_ALLOWED_PRIVATE_HOSTS` | No | For example `localhost:11434` for Ollama |
| `ROUTEDOCK_REASONING_CACHE` | No, `on` | |
| `ROUTEDOCK_CATALOG_OPENROUTER` | No, `true` | |

The other settings are listed in [Self-hosting](SELF_HOSTING.md#settings). Invalid configuration stops the server at startup with a message naming the variable.

## 8. Deployment

- **Docker Compose:** web, server, Postgres. Migrations run as a separate one-off step before the server starts.
- **Without Docker:** Node 24 and a Postgres database. This is also the development setup.
- **Serverless platforms are not a target for the gateway,** because of long streams and scheduled work.

## 9. Observability

- Structured JSON logs with a request ID, after redaction.
- `/healthz` and `/readyz`.
- There is no metrics endpoint yet.

## 10. Testing

| Level | Covers | Needs |
|---|---|---|
| Unit | Adapters, generators, compatibility, pricing, crypto | Nothing |
| Integration | API routes, services, sync, gateway against mock providers | Postgres |
| End to end | Main user journeys and accessibility rules in a browser | Postgres, mock providers |
| Live | A real Ollama server | Opt-in. There are no live tests for paid providers yet |

Default CI runs the first three with a Postgres service container and no provider account. When Postgres is not available, integration tests fail with a clear message. They are not skipped silently.

Mock providers are used in tests only. The application has no "demo mode" that returns invented answers.

## 11. Decisions

| Decision | Alternative | Reason |
|---|---|---|
| Canonical format inside, Chat Completions outside | Use Chat Completions internally | It cannot carry reasoning state, and coding tasks would fail |
| Pass-through for Messages and Responses | Translate everything | Harnesses need exact behaviour from their native API |
| One server with roles | Separate services | Simple to self-host, and can still be split |
| Fastify, not Next.js route handlers, for the gateway | One Next.js application | Direct control of streaming, and the brief asks for it |
| Counters in memory | Redis | Fewer parts for a single user |
| Harness definitions in code | In the database | They contain logic and need review and tests |
