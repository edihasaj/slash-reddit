# slash-reddit

Local Reddit CLI for commenting, replying, submitting, and reading from the
command line — a sibling of [`slash-x`](https://github.com/edihasaj/slash-x) and
[`slash-linkedin`](https://github.com/edihasaj/slash-linkedin).

Uses Reddit's official OAuth API via a "script" app by default. Browser-cookie
access is fail-closed so schedulers and bridge services cannot automate a
personal browser session.

## Install
```bash
cd ~/Projects/slash-reddit
npm link        # exposes `slash-reddit` and `sr` on PATH
# or run directly: node cli.mjs ...
```

## Auth
Configure an approved Reddit script app for normal CLI use:
```bash
export REDDIT_CLIENT_ID=...
export REDDIT_CLIENT_SECRET=...
export REDDIT_USERNAME=...
export REDDIT_PASSWORD=...
slash-reddit check
```

Browser cookies are manual-only and require explicit opt-in on every command.
Never pass this flag from a scheduler or bridge service:
```bash
slash-reddit check --allow-cookie-auth --cookie-source chrome
```

Create the **script** app at
<https://www.reddit.com/prefs/apps> (redirect URI `http://localhost`), then set:
```bash
export REDDIT_CLIENT_ID=...        # shown under the app name
export REDDIT_CLIENT_SECRET=...    # the "secret" field
export REDDIT_USERNAME=yourname
export REDDIT_PASSWORD=...
```
(If your account has 2FA, append the code to the password as `password:123456`.)

## Comment / reply
```bash
# comment on a post (post URL, t3_<id>, or bare id)
slash-reddit comment https://www.reddit.com/r/SaaS/comments/abc123/title/ "Have you tried…"

# reply to a specific comment (comment URL → t1, or pass t1_<id>)
slash-reddit comment https://www.reddit.com/r/SaaS/comments/abc123/title/def456/ "Good point"

# from a file, machine-readable
slash-reddit comment t3_abc123 --file reply.md --json
```

## Search
```bash
slash-reddit search "looking for a crm" --subreddit SaaS --count 10 --json
slash-reddit search "agent runtime" --count 25 --json
```

Search requires OAuth. Browser-cookie searches are intentionally unavailable to
local tools such as slash-bridge unless a person explicitly opts in for one
manual invocation.

## Submit a post
```bash
slash-reddit submit SideProject --title "I built X" --text "Long story…"
slash-reddit submit webdev --title "Cool tool" --url https://example.com
```

## Commands
| Command | Description |
| --- | --- |
| `comment <target> [text]` | Comment on a post or reply to a comment |
| `submit <subreddit> --title …` | Create a self (`--text`) or link (`--url`) post |
| `search <query> [--subreddit …]` | Search fresh Reddit posts |
| `read <target>` | Show a post's title/body |
| `whoami` | Show the logged-in account |
| `check` | Verify credentials / login |

`<target>` accepts a Reddit URL, `t3_<id>` (post) / `t1_<id>` (comment), or a bare
post id. Comment URLs reply to that comment; post URLs comment on the post.
