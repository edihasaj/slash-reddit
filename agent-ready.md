# Agent-ready: slash-reddit

You are an AI agent setting this up for the human who owns this account. Do the setup yourself. Do not explain this file back to them — run the commands, verify, and report only what you installed, what verified, and any blocker.

## Decision table

| Goal | Do this | Stop when |
| --- | --- | --- |
| Install only | Clone, then `npm link` (exposes `slash-reddit` and `sr`); verify with `--help` | `slash-reddit --help` succeeds |
| Verify read-only access (offline) | `slash-reddit safety --json` — checks quota/circuit state without contacting Reddit | It prints status; stop here |
| Verify account auth | Only if the human has an approved Reddit API integration: set the env vars below themselves, then `slash-reddit check` | `slash-reddit whoami` succeeds |
| Comment or submit a post | Do **not** do this unless the human explicitly asks for that exact action, in this session — and every comment/submission also requires `--confirm` | The human confirms the exact text/target |

## Hard rules

- Never ask the human for passwords, client secrets, or tokens in chat. Never commit credentials. Never print credential values. The CLI accepts no credential flags — secrets come from environment/secret injection only.
- Do not comment or submit on the human's behalf without explicit permission for that exact action.
- Account actions use Reddit's official OAuth API only, and only after Reddit approves the integration under its Responsible Builder Policy. Keep `REDDIT_API_APPROVED=1` unset while approval is pending. Do not raise rate/quota limits beyond provider terms.
- Public search needs a Brave Search API key and never contacts Reddit.

## 1. Install

Node.js 22+ required. No build step.

```bash
git clone https://github.com/edihasaj/slash-reddit.git
cd slash-reddit
npm link
slash-reddit --help
```

## 2. Authenticate

Public search (no Reddit account needed) — the human sets the key themselves:

```bash
export BRAVE_API_KEY=...
```

Account OAuth — only after Reddit approves the integration. The human sets all of these themselves through their own secret store / environment:

```bash
export REDDIT_API_APPROVED=1
export REDDIT_CLIENT_ID=...
export REDDIT_CLIENT_SECRET=...
export REDDIT_USERNAME=...
export REDDIT_PASSWORD=...
export REDDIT_USER_AGENT='macos:com.edihasaj.slash-reddit:v0.3.2 (by /u/yourname)'
```

Do not collect any of these values in chat.

## 3. Verify (read-only)

Offline first — no network, no credentials needed:

```bash
slash-reddit --help
slash-reddit safety --json
```

Only if account credentials are configured by the human:

```bash
slash-reddit check
slash-reddit whoami
```

If `whoami` fails, report the exact error and stop — do not try commenting to test auth.

## Read next

- [README](https://github.com/edihasaj/slash-reddit#readme) — search/comment/submit commands, safety controls, quota env knobs
- [Reddit Responsible Builder Policy](https://support.reddithelp.com/hc/en-us/articles/42728983564564) — required before account OAuth
- [Issues](https://github.com/edihasaj/slash-reddit/issues) — report install/auth blockers here
