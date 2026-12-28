# Security design

Status: describes version 0.1. This is the internal security design. To report a vulnerability, see [SECURITY.md](../SECURITY.md) at the root of the repository.

RouteDock holds API keys that can spend money. An attacker who reads its database or its memory gets every connected provider account. The design starts from that.

## 1. Why this deserves attention

LiteLLM, the best-known open-source gateway in this category, had malicious releases published to PyPI twice in 2026: versions 1.82.7 and 1.82.8 in March, and 1.107.0 on 21 October. Both waves carried credential-stealing code. In October the Docker tags `latest`, `main-latest` and `main-stable` also served the bad build for a few hours ([Help Net Security](https://www.helpnetsecurity.com/2026/10/22/litellm-compromised-supply-chain-attack-pypi-docker/), [LiteLLM's March notice](https://docs.litellm.ai/blog/security-update-march-2026)).

For RouteDock this means that:

- The release pipeline and dependency tree are part of the threat model, not only the running application.
- The LiteLLM harness generator must pin a version, never suggest `latest`, and link to the advisories.

## 2. Assets

| Asset | If leaked |
|---|---|
| Provider credentials | Direct financial loss; access to the user's provider account |
| `ROUTEDOCK_MASTER_KEY` | Decrypts every stored credential when combined with the database |
| RouteDock API keys | Spend through the user's connected providers |
| Prompts and responses | Source code, personal data, secrets pasted into prompts |
| Reasoning state cache | Fragments of model reasoning about the user's code |
| Session cookies | Full control of an account |

## 3. Trust boundaries

```
 Browser --(session cookie)--> Web --> Control API --\
                                                      >--> Postgres (ciphertext only)
 Harness --(RouteDock key)-----------> Gateway -------/
                                          |
                                          +--(decrypted provider key)--> Provider
```

- The browser is untrusted. It never receives a stored provider secret, whole or in part beyond the last four characters.
- The harness is semi-trusted. It holds a RouteDock key that can be revoked and limited.
- Provider responses are untrusted input. They are parsed with schemas and rendered as text.

## 4. Provider credentials

**Encryption.** AES-256-GCM through Node's built-in `crypto`. Each record has a random 96-bit nonce. The encryption key is derived with HKDF-SHA-256 from `ROUTEDOCK_MASTER_KEY`, with a separate `info` label for each purpose.

**Binding.** The additional authenticated data is `credential:v1:<accountId>:<providerId>`. Ciphertext copied from one row to another fails to decrypt.

**Stored columns:** `ciphertext`, `nonce`, `authTag`, `keyVersion`, `lastFour`. If a key is shorter than 12 characters, `lastFour` is left empty.

**Rotation.** `ROUTEDOCK_MASTER_KEY_PREVIOUS` lets the application read old records while `npm run keys:rotate` re-encrypts them.

**Startup.** The server refuses to start if the master key is missing, is shorter than 32 bytes, or matches the value in `.env.example`.

**Use.** Decryption happens only inside the provider client, just before the request. JavaScript strings cannot be reliably erased from memory, so this design does not claim to protect against someone who can read the process's memory.

**Editing** means replacing. There is no endpoint that returns a stored credential. **Deletion** removes the row immediately. Backups made earlier still hold the ciphertext, and the documentation says so.

## 5. RouteDock API keys

- Format: `rdk_` (`mdk_` in keys from before the rename) followed by 32 random bytes in base62 and a short checksum, so secret scanners can recognise a leaked key.
- Only an HMAC-SHA-256 digest and a display prefix are stored. A fast keyed hash is suitable here because the keys are random, unlike passwords.
- The full key is shown once, at creation.
- Per-key limits: allowed models, allowed provider accounts, requests per minute, expiry, and an optional monthly budget. The budget is enforced on estimated cost, and the UI says that it is approximate.
- Accepted headers: `Authorization: Bearer`, and `x-api-key` for clients that use the Anthropic format.

## 6. Users and sessions

- Authentication uses Better Auth with email and password. Hand-written session handling is a common source of vulnerabilities.
- The first account becomes the administrator. Creating it needs a one-time setup token printed to the server log, so that a stranger cannot claim a newly exposed instance.
- Registration is then closed. Administrators invite others.
- Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` whenever the public URL is HTTPS. State-changing requests also check `Origin`.
- Every query for user-owned data is filtered by `userId` in the service layer. Cross-user access has its own test suite.

## 7. Harness configuration

This is where a careless design would leak secrets, because the output is meant to be copied and committed.

1. Generated configuration contains an environment variable reference or a placeholder, never a real key. The generator's input type has no field for a secret, so this holds by construction.
2. When a harness can only accept a key through its settings screen, the instructions say so. RouteDock does not write the key into a file instead.
3. Files likely to be committed, such as project-level configuration, carry a warning.
4. RouteDock never writes to the user's machine. A download is a file the user saves and moves.
5. No `curl | sh` command is generated.
6. User-controlled values are serialised by a real JSON, YAML or TOML library or a tested shell-quoting function. They are never pasted into a template string.

## 8. Server-side request forgery

Users can set the Ollama base URL, so the server can be asked to connect to an address someone else chose. Ollama usually runs on a private address, so blocking private ranges outright would break the feature.

- Fixed-host providers ignore any submitted base URL.
- Only administrators can add a private or loopback address, by adding it to `ROUTEDOCK_ALLOWED_PRIVATE_HOSTS`.
- Link-local and cloud metadata addresses, such as `169.254.169.254` and `fd00:ec2::254`, are always blocked.
- The hostname is resolved once, checked, and the connection made to that same address. This prevents DNS rebinding.
- Redirects are not followed.
- Upstream error bodies are parsed and summarised, not echoed in full.

## 9. Logging and stored content

- `RequestLog` holds metadata only: model, status, latency, token counts and error code. It has no column for prompts or responses, so a setting cannot start recording them by accident.
- The logger redacts by field name and also by pattern, covering known provider key formats. A test sends canary secrets through every error path and searches the logs, database and HTTP responses for them.
- Upstream error messages can contain part of a key. They pass through the same redaction before being stored or returned.
- Request metadata is kept for 30 days by default.
- RouteDock sends no telemetry.

### Reasoning state cache

Some providers require reasoning data to be sent back on the next turn, and many harnesses drop it (see [PROVIDER_ADAPTERS.md](PROVIDER_ADAPTERS.md), section 4). The gateway keeps it for a short time. This is the only model output RouteDock stores, so it has its own rules:

- Encrypted with the same scheme, under a separate derived key.
- Keyed by API key and tool call ID. One key can never read another's entries.
- Expires after 24 hours by default.
- `ROUTEDOCK_REASONING_CACHE=off` disables it. The affected combinations then show a compatibility warning.

## 10. Web application

- A strict Content Security Policy with nonces and no `unsafe-inline` scripts. Inline styles are allowed, because the interface library positions menus with them.
- Model output in the playground is rendered as sanitised Markdown. Remote images are not loaded, because an image URL can carry data out of the page.
- Provider descriptions are treated as plain text.
- Rate limits on login, key creation, connection tests and the playground.
- CORS is off for `/v1` by default. API keys do not belong in browsers.

## 11. Supply chain and release

Done:

- `package-lock.json` is committed and CI installs with `npm ci`.
- Install scripts of dependencies do not run. Current npm versions block them, and none is approved.
- Automated update pull requests wait 7 days after a release.
- GitHub Actions are pinned to commit hashes, and the default token is read-only.
- Images run as a non-root user. The server's file system is read-only.

Before the first published release:

- A release job that is separate from the test job and the only one with publishing rights, using OIDC and no stored token.
- Signed images with provenance and an SBOM.

## 12. Deployment defaults

- Docker Compose binds to `127.0.0.1`. Exposing the service is a deliberate step, documented with a TLS reverse proxy example.
- Postgres has no published port.
- Compose has no default passwords and fails if they are not set.

## 13. Threats and responses

| Threat | Response | Remaining risk |
|---|---|---|
| Database stolen | Credentials encrypted, API keys hashed | Metadata and email addresses are readable |
| Database and master key stolen | None once both are held | Provider keys must be rotated at the provider; documented |
| RouteDock key leaked | Revocation, per-key limits, usage view | Spend until revoked |
| One user reads another's data | Scoping in every service, and tests | A missed query; reduced by the test suite |
| Malicious provider response | Schema parsing, size limits, sanitised output | Parser defects |
| Malicious dependency | Section 11 | Cannot be fully removed |
| Administrator of the instance | None | An instance's administrator can reach its keys. Users should only connect keys to an instance they trust |

## 14. Security tests

| Test | Must show |
|---|---|
| Encryption | Tampered ciphertext, nonce or tag fails; a ciphertext moved to another row fails |
| Secret canary | A known fake key never appears in responses, logs, generated configuration or client bundles |
| Authorisation | Every user-owned route returns 404 for another user's resource |
| SSRF | Metadata, link-local, rebinding and redirect cases are refused |
| Generator injection | Hostile model names and URLs cannot break out of JSON, YAML, TOML or shell output |
| API keys | Revoked, expired, malformed and over-limit keys are refused |
