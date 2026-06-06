#!/usr/bin/env node
// slash-reddit — Edi's local Reddit CLI. Comment / reply / submit / read.
// No dependencies; uses Reddit's official OAuth API via a "script" app.

const HELP = `slash-reddit — comment on and post to Reddit from the command line

Usage:
  slash-reddit comment <target> <text>    Comment on a post or reply to a comment
  slash-reddit comment <target> --file f  Read the body from a file
  slash-reddit submit <subreddit> --title <t> [--text <body> | --url <link>]
  slash-reddit read <target>              Show a post (title + body)
  slash-reddit whoami                     Show the logged-in account
  slash-reddit check                      Verify credentials / login

<target> can be a Reddit URL, a t3_<id> (post) / t1_<id> (comment), or a bare
post id. Comment URLs reply to that comment; post URLs comment on the post.

Auth (Reddit "script" app — https://www.reddit.com/prefs/apps):
  REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET, REDDIT_USERNAME, REDDIT_PASSWORD
  (or pass --client-id --client-secret --username --password)

Options:
  --file <path>   Read body text from a file
  --title <t>     Title (submit)
  --text <s>      Self-post body (submit)
  --url <u>       Link URL (submit)
  --json          Machine-readable JSON output

Examples:
  slash-reddit comment https://www.reddit.com/r/SaaS/comments/abc123/title/ "Nice, have you tried…"
  slash-reddit submit SideProject --title "I built X" --text "Long story…"
`;

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (key === "json") out.flags.json = true;
      else out.flags[key] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

function cfg(flags) {
  const username = flags.username || process.env.REDDIT_USERNAME || "";
  return {
    clientId: flags["client-id"] || process.env.REDDIT_CLIENT_ID || "",
    clientSecret: flags["client-secret"] || process.env.REDDIT_CLIENT_SECRET || "",
    username,
    password: flags.password || process.env.REDDIT_PASSWORD || "",
    ua: process.env.REDDIT_USER_AGENT || `slash-reddit/0.1 by u_${username || "anon"}`,
    token: "",
  };
}

async function login(c) {
  if (!c.clientId || !c.clientSecret || !c.username || !c.password) {
    throw new Error("Missing credentials. Need REDDIT_CLIENT_ID/SECRET/USERNAME/PASSWORD (script app at reddit.com/prefs/apps).");
  }
  const basic = Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64");
  const res = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded", "user-agent": c.ua },
    body: new URLSearchParams({ grant_type: "password", username: c.username, password: c.password }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`login failed (${res.status}): ${j.error || j.message || "check creds / 2FA"}`);
  c.token = j.access_token;
  return c;
}

async function oauth(c, method, path, form) {
  const init = { method, headers: { authorization: `Bearer ${c.token}`, "user-agent": c.ua } };
  if (form) {
    init.headers["content-type"] = "application/x-www-form-urlencoded";
    init.body = new URLSearchParams(form);
  }
  const res = await fetch(`https://oauth.reddit.com${path}`, init);
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = undefined; }
  if (!res.ok) throw new Error(`${res.status}: ${(j && (j.message || j.error)) || text.slice(0, 200)}`);
  return j ?? {};
}

// Resolve a URL / id into a thing fullname (t3_<post> or t1_<comment>).
function resolveThing(ref) {
  ref = String(ref).trim();
  if (/^t[135]_[a-z0-9]+$/i.test(ref)) return ref;
  // comment URL: /comments/<postid>/<slug>/<commentid>
  const cm = /\/comments\/[a-z0-9]+\/[^/]+\/([a-z0-9]+)/i.exec(ref);
  if (cm) return `t1_${cm[1]}`;
  const pm = /\/comments\/([a-z0-9]+)/i.exec(ref);
  if (pm) return `t3_${pm[1]}`;
  if (/^[a-z0-9]+$/i.test(ref)) return `t3_${ref}`;
  throw new Error(`could not resolve a Reddit post/comment from "${ref}"`);
}

async function readBody(parsed, idx) {
  if (parsed.flags.file) {
    const { readFile } = await import("node:fs/promises");
    return (await readFile(parsed.flags.file, "utf8")).trim();
  }
  return (parsed._[idx] || "").trim();
}

function done(parsed, obj) {
  if (parsed.flags.json) console.log(JSON.stringify(obj, null, 2));
  else if (obj.success) console.log(`✅ ${obj.message || "done"}${obj.url ? `\n🔗 ${obj.url}` : ""}`);
  else console.error(`❌ ${obj.error}`);
  process.exit(obj.success ? 0 : 1);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const cmd = parsed._[0];
  if (!cmd || cmd === "help" || parsed.flags.help) { console.log(HELP); process.exit(0); }
  const c = cfg(parsed.flags);

  try {
    if (cmd === "whoami" || cmd === "check") {
      await login(c);
      const me = await oauth(c, "GET", "/api/v1/me");
      return done(parsed, { success: true, message: `logged in as u/${me.name}`, user: me.name });
    }

    if (cmd === "comment" || cmd === "reply") {
      const target = parsed._[1];
      if (!target) throw new Error("usage: slash-reddit comment <post-or-comment> <text>");
      const text = await readBody(parsed, 2);
      if (!text) throw new Error("empty body (pass <text> or --file)");
      await login(c);
      const thing = resolveThing(target);
      const r = await oauth(c, "POST", "/api/comment", { thing_id: thing, text, api_type: "json" });
      const errs = r?.json?.errors || [];
      if (errs.length) throw new Error(String(errs[0]));
      const t = r?.json?.data?.things?.[0]?.data;
      const url = t?.permalink ? `https://www.reddit.com${t.permalink}` : "";
      return done(parsed, { success: true, message: "comment posted", id: t?.id, url });
    }

    if (cmd === "submit") {
      const sub = parsed._[1];
      const title = parsed.flags.title;
      if (!sub || !title) throw new Error("usage: slash-reddit submit <subreddit> --title <t> [--text <body> | --url <link>]");
      await login(c);
      const form = { sr: sub.replace(/^r\//, ""), title, api_type: "json" };
      if (parsed.flags.url) { form.kind = "link"; form.url = parsed.flags.url; }
      else { form.kind = "self"; form.text = parsed.flags.text || (await readBody(parsed, 99)) || ""; }
      const r = await oauth(c, "POST", "/api/submit", form);
      const errs = r?.json?.errors || [];
      if (errs.length) throw new Error(String(errs[0]));
      const url = r?.json?.data?.url || "";
      return done(parsed, { success: true, message: "post submitted", url });
    }

    if (cmd === "read") {
      const target = parsed._[1];
      if (!target) throw new Error("usage: slash-reddit read <post>");
      await login(c);
      const thing = resolveThing(target);
      const r = await oauth(c, "GET", `/api/info?id=${thing}`);
      const d = r?.data?.children?.[0]?.data;
      if (!d) throw new Error("not found");
      return done(parsed, { success: true, message: `${d.title || d.body || ""}`.slice(0, 300),
        title: d.title, body: d.selftext || d.body, score: d.score,
        url: d.permalink ? `https://www.reddit.com${d.permalink}` : "" });
    }

    throw new Error(`unknown command "${cmd}" (try: slash-reddit help)`);
  } catch (e) {
    return done(parsed, { success: false, error: String(e.message || e) });
  }
}

main();
