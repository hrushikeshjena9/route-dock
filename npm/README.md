# RouteDock

Every AI model. Every harness. One connection.

RouteDock is a free web application that runs on your own computer. Compare AI models and prices, connect your own provider accounts or Ollama, and get a ready configuration for Claude Code, Codex CLI, OpenCode, Zed, Aider and others.

## Before you start

You need Node.js 24 or newer and PostgreSQL 16 or newer, on macOS or Linux. On a Mac with Homebrew:

```bash
brew install postgresql@18
```

## Install and start

```bash
npm i -g routedock
```

```bash
routedock start
```

The first start prints a link. Open it to create your account. After that, RouteDock is at <http://localhost:3100>. Press Ctrl+C to stop it.

If npm says that it has no permission to install, leave out `-g` and start RouteDock from the same folder with `npx routedock start`.

## Commands

| Command | What it does |
|---|---|
| `routedock start` | Starts RouteDock |
| `routedock stop` | Stops RouteDock and its database |
| `routedock sync` | Updates AI models and prices now |
| `routedock rotate-keys` | Encrypts the saved provider keys again after you changed the master key |

To update, stop RouteDock, run `npm i -g routedock` again, and start it.

## Your data

Settings and data are in the folder `.routedock` in your home folder. They stay there when you update or remove the package. Keep a copy of `ROUTEDOCK_MASTER_KEY` from `.routedock/.env`: saved provider keys cannot be read without it.

RouteDock uses its own private PostgreSQL there and does not touch other databases. Prompts and answers are not stored, and no usage data is sent anywhere.

## Good to know

- You use your own provider accounts, and the providers bill you directly.
- RouteDock was tried on macOS. Linux was not tried yet.
- Not every tool was tried with a real installation. The app says so where that is the case.

RouteDock is an independent project. It is not affiliated with the providers and tools it names. MIT License.
