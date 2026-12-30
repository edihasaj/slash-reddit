# slash-reddit

Local Reddit CLI for commenting, replying, submitting, and reading from the
command line — a sibling of [`slash-x`](https://github.com/edihasaj/slash-x) and
[`slash-linkedin`](https://github.com/edihasaj/slash-linkedin).

Searches public Reddit pages through Brave Search. Account actions use Reddit's
official OAuth API only. Browser cookies and legacy `.json` endpoints are
unsupported.

## Set up with your AI agent

Point your AI agent at [agent-ready.md](https://raw.githubusercontent.com/edihasaj/slash-reddit/master/agent-ready.md):

```text
Set me up on slash-reddit: https://raw.githubusercontent.com/edihasaj/slash-reddit/master/agent-ready.md
```

## Install
```bash
cd ~/Projects/slash-reddit
npm link        # exposes `slash-reddit` and `sr` on PATH
# or run directly: node cli.mjs ...
```

## Public search

Search needs a [Brave Search API](https://brave.com/search/api/) key and never
contacts Reddit:

```bash
export BRAVE_API_KEY=...
slash-reddit search "Cotypist alternative" --subreddit macapps --time month
```

The default 30-search daily budget is approximately 900 searches/month, fitting
inside Brave's current $5 monthly credit at $5 per 1,000 searches. Brave result
storage requires explicit plan rights, so persistent result caching is disabled
unless `BRAVE_SEARCH_STORAGE_APPROVED=1` is set. Each request enables Brave's
extra snippets and merges the distinct excerpts into one bounded result body,
giving the downstream relevance judge more context without another API call.
If the active Brave plan rejects that option, search retries with the standard
snippet contract inside the same local budget slot.

## Account OAuth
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
export REDDIT_USER_AGENT='macos:com.edihasaj.slash-reddit:v0.3.2 (by /u/yourname)'
slash-reddit check
```

`REDDIT_API_APPROVED=1` is a local assertion, not a substitute for Reddit's
approval. Keep it unset while an account restriction or API application is
pending. Secrets come from environment/secret injection only; the CLI does not
accept credential flags.

## Safety controls

- Public search: 30 Brave requests/day and at least 1.1 seconds between calls.
- Account actions: 200 Reddit OAuth requests/day and at least five seconds between calls.
- Both quotas are shared across every CLI process.
- Brave results are cached only when the active plan grants storage rights.
- OAuth tokens cached in a mode-0600 state file to avoid repeated logins.
- HTTP 401/403 opens a 24-hour circuit; HTTP 429 honors provider reset headers.
- Every comment/submission requires `--confirm`.
- `slash-reddit safety --json` inspects quota/circuit state without contacting Reddit.

Overrides: `REDDIT_DAILY_REQUEST_LIMIT`, `REDDIT_MIN_REQUEST_INTERVAL_MS`,
`REDDIT_ENFORCEMENT_BLOCK_SECONDS`, and `REDDIT_STATE_PATH` for account access;
`BRAVE_REDDIT_DAILY_REQUEST_LIMIT`,
`BRAVE_REDDIT_MIN_REQUEST_INTERVAL_MS`, `BRAVE_REDDIT_CACHE_TTL_SECONDS`,
`BRAVE_REDDIT_BLOCK_SECONDS`, and `BRAVE_REDDIT_STATE_PATH` for search. Never
raise limits beyond provider terms or the configured spending cap.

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

Search uses Brave's public index and returns Reddit URLs/snippets in the existing
machine-readable contract. Search rows label `body_provenance=brave_snippets`
and include `body_chars` so downstream quality reports can distinguish enriched
search excerpts from hydrated Reddit/archive bodies. It does not log into or
send requests to Reddit.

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
