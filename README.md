# slash-reddit

Local Reddit CLI for commenting, replying, submitting, and reading from the
command line — a sibling of [`slash-x`](https://github.com/edihasaj/slash-x) and
[`slash-linkedin`](https://github.com/edihasaj/slash-linkedin).

Uses Reddit's official OAuth API only. Browser cookies and legacy `.json`
endpoints are unsupported.

## Install
```bash
cd ~/Projects/slash-reddit
npm link        # exposes `slash-reddit` and `sr` on PATH
# or run directly: node cli.mjs ...
```

## Auth
Reddit requires explicit API approval under its
[Responsible Builder Policy](https://support.reddithelp.com/hc/en-us/articles/42728983564564)
and [Data API Terms](https://redditinc.com/policies/data-api-terms). After Reddit
approves the integration, configure the approved script app:
```bash
export REDDIT_API_APPROVED=1
export REDDIT_CLIENT_ID=...
export REDDIT_CLIENT_SECRET=...
export REDDIT_USERNAME=...
export REDDIT_PASSWORD=...
export REDDIT_USER_AGENT='macos:com.edihasaj.slash-reddit:v0.2.0 (by /u/yourname)'
slash-reddit check
```

`REDDIT_API_APPROVED=1` is a local assertion, not a substitute for Reddit's
approval. Keep it unset while an account restriction or API application is
pending. Secrets come from environment/secret injection only; the CLI does not
accept credential flags.

## Safety controls

- One cross-process quota: 200 Reddit requests/day by default.
- At least five seconds between requests across all CLI processes.
- Search results cached for 15 minutes.
- OAuth tokens cached in a mode-0600 state file to avoid repeated logins.
- HTTP 401/403 opens a 24-hour circuit; HTTP 429 honors provider reset headers.
- Every comment/submission requires `--confirm`.
- `slash-reddit safety --json` inspects quota/circuit state without contacting Reddit.

Overrides: `REDDIT_DAILY_REQUEST_LIMIT`, `REDDIT_MIN_REQUEST_INTERVAL_MS`,
`REDDIT_SEARCH_CACHE_TTL_SECONDS`, `REDDIT_ENFORCEMENT_BLOCK_SECONDS`, and
`REDDIT_STATE_PATH`. Never raise limits beyond Reddit's written approval.

## Comment / reply
```bash
# comment on a post (post URL, t3_<id>, or bare id)
slash-reddit comment https://www.reddit.com/r/SaaS/comments/abc123/title/ "Have you tried…" --confirm

# reply to a specific comment (comment URL → t1, or pass t1_<id>)
slash-reddit comment https://www.reddit.com/r/SaaS/comments/abc123/title/def456/ "Good point" --confirm

# from a file, machine-readable
slash-reddit comment t3_abc123 --file reply.md --confirm --json
```

## Search
```bash
slash-reddit search "looking for a crm" --subreddit SaaS --count 10 --json
slash-reddit search "agent runtime" --count 25 --json
```

Search requires approved OAuth and uses only `oauth.reddit.com`.

## Submit a post
```bash
slash-reddit submit SideProject --title "I built X" --text "Long story…" --confirm
slash-reddit submit webdev --title "Cool tool" --url https://example.com --confirm
```

## Commands
| Command | Description |
| --- | --- |
| `comment <target> [text] --confirm` | Comment on a post or reply to a comment |
| `submit <subreddit> --title … --confirm` | Create a self (`--text`) or link (`--url`) post |
| `search <query> [--subreddit …]` | Search fresh Reddit posts |
| `read <target>` | Show a post's title/body |
| `whoami` | Show the logged-in account |
| `check` | Verify credentials / login |
| `safety` | Show local quota, cache, and circuit status without network access |

`<target>` accepts a Reddit URL, `t3_<id>` (post) / `t1_<id>` (comment), or a bare
post id. Comment URLs reply to that comment; post URLs comment on the post.
