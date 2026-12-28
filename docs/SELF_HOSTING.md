# Self-hosting

`npm i -g routedock` installs RouteDock. `routedock start` runs it at <http://localhost:3100> and its gateway for your tools at <http://localhost:4100/v1>. The settings are in the file `.routedock/.env` in your home folder. Restart RouteDock after you change one.

To keep settings and data somewhere else, set `ROUTEDOCK_HOME` to that folder before you start RouteDock. With Docker, or when you run the source code with `npm start`, they are in the folder of the source code.

## First account

At the first start the server prints a link with a one-time token. Open it to create the administrator. After that nobody can register. Invite others under Settings, Users. The link works for seven days and you send it yourself, because RouteDock sends no email.

## Settings

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | Required | PostgreSQL. Docker Compose sets it for you |
| `ROUTEDOCK_MASTER_KEY` | Required | Encrypts provider keys. 32 random bytes as base64 or hex |
| `ROUTEDOCK_PUBLIC_URL` | Required | Address of the web application, exactly as typed in the browser |
| `ROUTEDOCK_GATEWAY_URL` | Required | Address written into harness configuration, without `/v1` |
| `POSTGRES_PASSWORD` | Required with Docker | Letters and digits only |
| `ROUTEDOCK_HOST`, `ROUTEDOCK_PORT` | `127.0.0.1`, `4100` | Where the server listens |
| `ROUTEDOCK_SERVER_URL` | `http://127.0.0.1:4100` | How the web application reaches the server |
| `ROUTEDOCK_WEB_HOST`, `ROUTEDOCK_WEB_PORT` | `127.0.0.1`, `3100` | Where the web application listens. Docker uses its own |
| `ROUTEDOCK_ALLOWED_PRIVATE_HOSTS` | None | Private addresses that users may connect to, as `host:port` separated by commas |
| `ROUTEDOCK_DOCKER_PRIVATE_HOSTS` | `host.docker.internal:11434` | The same, for Docker Compose |
| `ROUTEDOCK_CATALOG_OPENROUTER` | `true` | Read OpenRouter's public model list |
| `ROUTEDOCK_SYNC_ON_START` | `true` | Update the catalog at start if an update is due. When off, the first one comes a full interval after the start |
| `ROUTEDOCK_REASONING_CACHE` | `on` | Keep encrypted reasoning data for 24 hours, so that multi-step tool use works |
| `ROUTEDOCK_TRUST_PROXY` | `false` | Take the visitor's address from `X-Forwarded-For`. Only behind a proxy that sets it |
| `ROUTEDOCK_PROVIDER_BASE_URLS` | `{}` | Other addresses for providers, as JSON |
| `ROUTEDOCK_LOG_LEVEL` | `info` | |
| `ROUTEDOCK_ROLE` | `all` | `all`, `api`, `gateway` or `worker`, for running parts separately |

How often the catalog and provider status are updated is set in the application, under Settings, Instance.

## Ollama

Ollama has no password, so RouteDock connects only to addresses an administrator allows. Without Docker, `localhost:11434` is allowed by the example settings. With Docker, use `http://host.docker.internal:11434` as the address when you connect Ollama. On Linux, Ollama must also listen on the Docker network, not only on `127.0.0.1`.

## Open it to a network

Both parts listen only on your own computer by default. To use RouteDock from other computers, put a reverse proxy with HTTPS in front. Never send keys over plain HTTP.

An example for [Caddy](https://caddyserver.com), which gets certificates by itself:

```
routedock.example.com {
  reverse_proxy 127.0.0.1:3100
}
models-api.example.com {
  reverse_proxy 127.0.0.1:4100 {
    flush_interval -1
  }
}
```

Then set these values and restart:

```
ROUTEDOCK_PUBLIC_URL=https://routedock.example.com
ROUTEDOCK_GATEWAY_URL=https://models-api.example.com
ROUTEDOCK_TRUST_PROXY=true
```

Harnesses need only the gateway address. If only you use the web application, leave it reachable from your own computer or VPN only. Turn off response buffering in any other proxy, or answers will not stream, and allow requests that last several minutes.

## Update

Back up first and stop RouteDock. Install it again, which gets the newest version, then start it:

```bash
npm i -g routedock
```

```bash
routedock start
```

Or with Docker:

```bash
docker compose up -d --build
```

## Back up

You need two things, stored **apart from each other**: the database, and `ROUTEDOCK_MASTER_KEY`. Someone who has both can read the stored provider keys.

Without Docker, stop RouteDock and its database:

```bash
routedock stop
```

Copy the folder `.routedock/.data/postgres` to a safe place and run `routedock start` again. To restore, stop both in the same way and put the copy back.

With Docker:

```bash
docker compose exec -T db pg_dump -U routedock -Fc routedock > routedock.dump
```

To restore with Docker, which replaces the current data:

```bash
docker compose exec -T db pg_restore -U routedock -d routedock --clean --if-exists < routedock.dump
```

## Change the master key

1. Back up the database.
2. In the settings file, move the current key to `ROUTEDOCK_MASTER_KEY_PREVIOUS` and put a new one in `ROUTEDOCK_MASTER_KEY`.
3. Restart RouteDock.
4. Encrypt the stored keys again with `routedock rotate-keys`, or with Docker:

```bash
docker compose exec server node apps/server/dist/cli.mjs keys rotate
```

Everyone has to sign in again. A RouteDock API key moves to the new master key when it is next used, so keep the previous key set until all of them have been used once. If the old key was exposed, also replace the provider keys at the providers.

## Create .env without Node.js

`npm run setup` is the easy way. These commands do the same for Docker:

```bash
cp .env.example .env
```

```bash
openssl rand -base64 32
```

```bash
openssl rand -hex 24
```

Put the second result in `ROUTEDOCK_MASTER_KEY` and the third in `POSTGRES_PASSWORD`. Make the file readable only by you:

```bash
chmod 600 .env
```

## Several servers

Request limits are counted in the memory of each process, so with three gateway processes a key can make three times as many requests. Scheduled work runs only once, because the processes agree through the database. Budgets are counted in the database and apply to all.

## When something does not work

| Problem | Check |
|---|---|
| "address already in use" | Another program uses the port. Change `ROUTEDOCK_WEB_PORT` or `ROUTEDOCK_PORT`, and the matching public address |
| "PostgreSQL was not found" | Install it, or set `PG_BIN` to the folder that contains `initdb` |
| "RouteDock is already running" | Use the address it names. To restart it, press Ctrl+C in the terminal where it runs, then run `routedock start` again |
| "routedock: command not found" | Install it with `-g`. Without it, start RouteDock with `npx routedock start` in the folder where you installed it |
| npm has no permission to install | Leave out `-g`, then start RouteDock with `npx routedock start` in the same folder |
| Sign-in fails with "origin" in the log | `ROUTEDOCK_PUBLIC_URL` must match the address in the browser exactly, including the port |
| Ollama is refused | Its address must be in the list of allowed private addresses |
| Answers arrive all at once | A proxy is buffering the stream |
| An error with a request ID | Search the server log for that ID |

`/healthz` answers when the server runs, and `/readyz` when the database can also be reached.
