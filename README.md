# slash-reddit

Local Reddit CLI for commenting, replying, submitting, and reading from the
command line — a sibling of [`slash-x`](https://github.com/edihasaj/slash-x) and
[`slash-linkedin`](https://github.com/edihasaj/slash-linkedin).

Uses reddit.com browser cookies by default, with Reddit's official OAuth API via
a "script" app still supported as a fallback.

## Install
```bash
cd ~/Projects/slash-reddit
npm link        # exposes `slash-reddit` and `sr` on PATH
# or run directly: node cli.mjs ...
```

## Auth
Default auth reads your existing reddit.com browser login from Safari, Chrome,
Edge, or Firefox:
```bash
slash-reddit check
slash-reddit whoami
```

For launch agents or bridge services, pass a cookie explicitly instead of app
credentials:
```bash
export REDDIT_COOKIE_HEADER='reddit_session=...; token_v2=...'
# or only:
export REDDIT_SESSION=...
```

Useful cookie options:
```bash
slash-reddit check --cookie-source chrome
slash-reddit check --cookie-source safari --cookie-source firefox
slash-reddit check --chrome-profile "Default"
slash-reddit check --edge-profile "Default"
slash-reddit check --firefox-profile default-release
```

OAuth fallback: create a free **script** app at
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

Search uses the same browser-cookie or OAuth auth as posting and returns fresh
Reddit listing items as JSON for local tools such as slash-bridge.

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
