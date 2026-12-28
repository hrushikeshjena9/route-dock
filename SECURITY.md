# Security policy

RouteDock stores provider keys, so security reports have priority.

## Report a vulnerability

**Do not open a public issue.** Use "Report a vulnerability" on the repository's Security tab on GitHub. Include the version, the steps, and what an attacker could do. Never include a real key.

You will get an answer as soon as a maintainer can look at it. This is a volunteer project and cannot promise a time. We tell you when a fix is ready and name you in the notes if you like.

## Supported versions

Until 1.0, only the latest release gets security fixes.

## What is in scope

For example: reading another user's data or keys, a key in a log, page or generated configuration, making the server connect to an address it should not, and running code through a model's answer or a catalog entry.

An administrator of an instance can reach the keys stored in it. That is a known limit and not a vulnerability. Connect your keys only to an instance you trust.

## If a key may have leaked

1. Revoke it at the provider first. Deleting it in RouteDock does not make it invalid.
2. Revoke the RouteDock keys that could use it, under API Keys.
3. If the server or its `.env` was exposed, create a new master key as described in [Self-hosting](docs/SELF_HOSTING.md#change-the-master-key).

The design is described in [docs/SECURITY.md](docs/SECURITY.md).
