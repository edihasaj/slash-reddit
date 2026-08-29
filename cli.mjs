#!/usr/bin/env node
// slash-reddit — Edi's approved-OAuth Reddit CLI.

import {
  getCachedSearch,
  getCachedToken,
  observeResponse,
  reserveRequest,
  safetyConfig,
  safetySnapshot,
  setCachedSearch,
  setCachedToken,
  tokenKey,
} from "./safety.mjs";
import packageJson from "./package.json" with { type: "json" };

const HELP = `slash-reddit — comment on and post to Reddit from the command line

Usage:
  slash-reddit comment <target> <text>    Comment on a post or reply to a comment
  slash-reddit comment <target> --file f  Read the body from a file
  slash-reddit submit <subreddit> --title <t> [--text <body> | --url <link>]
  slash-reddit search <query> [--subreddit r] [--count n]
  slash-reddit read <target>              Show a post (title + body)
  slash-reddit whoami                     Show the logged-in account
  slash-reddit check                      Verify credentials / login
  slash-reddit safety                     Show local quota/circuit status (offline)

<target> can be a Reddit URL, a t3_<id> (post) / t1_<id> (comment), or a bare
post id. Comment URLs reply to that comment; post URLs comment on the post.

Auth:
  Approved OAuth only. Requires REDDIT_API_APPROVED=1 plus
  REDDIT_CLIENT_ID/SECRET/USERNAME/PASSWORD and REDDIT_USER_AGENT.

Options:
  --file <path>             Read body text from a file
  --title <t>               Title (submit)
  --text <s>                Self-post body (submit)
  --url <u>                 Link URL (submit)
  --count <n>               Result count (search)
  --subreddit <name>        Restrict search to subreddit
  --sort <new|relevance>    Search sort (default: new)
  --time <day|week|month>   Search time window (default: week)
  --confirm                 Required for every comment or submission
  -h, --help                Show help
  --version                 Print version
  --json                    Machine-readable JSON output

Examples:
  slash-reddit comment <url> "Helpful reply" --confirm
  slash-reddit submit SideProject --title "I built X" --text "Long story…" --confirm
  slash-reddit search "looking for a crm" --subreddit SaaS --count 10 --json
  slash-reddit safety --json
`;

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") {
      out.flags.help = true;
      continue;
    }
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (["json", "help", "version", "confirm"].includes(key)) {
        out.flags[key] = true;
      }
      else out.flags[key] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

function env(name) {
  const value = process.env[name];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function cfg(flags) {
  const username = env("REDDIT_USERNAME");
  return {
    approved: ["1", "true", "yes"].includes(env("REDDIT_API_APPROVED").toLowerCase()),
    clientId: env("REDDIT_CLIENT_ID"),
    clientSecret: env("REDDIT_CLIENT_SECRET"),
    username,
    password: env("REDDIT_PASSWORD"),
    ua: env("REDDIT_USER_AGENT"),
    safety: safetyConfig(),
    token: "",
  };
}

function hasOAuthCreds(c) {
  return Boolean(c.clientId && c.clientSecret && c.username && c.password);
}

async function login(c) {
  if (!c.approved) {
    throw new Error(
      "Reddit API approval is required. Keep REDDIT_API_APPROVED unset until " +
      "Reddit explicitly approves this integration."
    );
  }
  if (!c.clientId || !c.clientSecret || !c.username || !c.password) {
    throw new Error("Missing OAuth credentials. Need REDDIT_CLIENT_ID/SECRET/USERNAME/PASSWORD.");
  }
  if (!c.ua || c.ua.length < 20 || !/slash-reddit/i.test(c.ua) || !c.ua.includes(c.username)) {
    throw new Error(
      "REDDIT_USER_AGENT must uniquely identify slash-reddit and include REDDIT_USERNAME."
    );
  }
  const key = tokenKey(c.clientId, c.username);
  const cached = await getCachedToken(c.safety, key);
  if (cached) return { kind: "oauth", token: cached, ua: c.ua, safety: c.safety };
  await reserveRequest(c.safety);
  const basic = Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64");
  const res = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded", "user-agent": c.ua },
    body: new URLSearchParams({ grant_type: "password", username: c.username, password: c.password }),
  });
  await observeResponse(c.safety, res);
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`login failed (${res.status}): ${j.error || j.message || "check creds / 2FA"}`);
  c.token = j.access_token;
  await setCachedToken(c.safety, key, c.token, j.expires_in);
  return { kind: "oauth", token: c.token, ua: c.ua, safety: c.safety };
}

async function resolveAuth(c) {
  if (!hasOAuthCreds(c)) {
    throw new Error("Approved OAuth is required; browser-cookie auth is not supported.");
  }
  return login(c);
}

async function oauth(auth, method, path, form) {
  const init = { method, headers: { authorization: `Bearer ${auth.token}`, "user-agent": auth.ua } };
  if (form) {
    init.headers["content-type"] = "application/x-www-form-urlencoded";
    init.body = new URLSearchParams(form);
  }
  await reserveRequest(auth.safety);
  const res = await fetch(`https://oauth.reddit.com${path}`, init);
  await observeResponse(auth.safety, res);
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = undefined; }
  if (!res.ok) throw new Error(`${res.status}: ${(j && (j.message || j.error)) || text.slice(0, 200)}`);
  return j ?? {};
}

async function redditApi(auth, method, path, form) {
  return oauth(auth, method, path, form);
}

async function redditSearch(auth, { query, subreddit = "", count = 25, sort = "new", time = "week" }) {
  const params = new URLSearchParams({
    q: query,
    sort,
    t: time,
    limit: String(Math.min(Math.max(Number(count) || 25, 1), 100)),
    restrict_sr: subreddit ? "1" : "0",
  });
  const sr = subreddit ? `/r/${encodeURIComponent(subreddit.replace(/^r\//, ""))}` : "";
  const path = `${sr}/search`;
  const cacheKey = JSON.stringify({ query, subreddit, count, sort, time });
  const cached = await getCachedSearch(auth.safety, cacheKey);
  if (cached) return { items: cached, cached: true };
  await reserveRequest(auth.safety);
  const res = await fetch(`https://oauth.reddit.com${path}?${params}`, {
    headers: { authorization: `Bearer ${auth.token}`, "user-agent": auth.ua },
  });
  await observeResponse(auth.safety, res);
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = undefined; }
  if (!res.ok) throw new Error(`${res.status}: ${(j && (j.message || j.error)) || text.slice(0, 200)}`);
  const children = j?.data?.children || [];
  const items = children.map((child) => {
    const d = child?.data || {};
    const permalink = d.permalink ? `https://www.reddit.com${d.permalink}` : "";
    return {
      id: d.id || "",
      fullname: d.name || (d.id ? `t3_${d.id}` : ""),
      subreddit: d.subreddit || subreddit || "",
      title: d.title || "",
      body: d.selftext || "",
      author: d.author || "",
      score: d.score || 0,
      num_comments: d.num_comments || 0,
      created_utc: d.created_utc || null,
      url: d.url_overridden_by_dest || d.url || permalink,
      permalink,
    };
  }).filter((item) => item.id);
  await setCachedSearch(auth.safety, cacheKey, items);
  return { items, cached: false };
}

function accountName(me) {
  return me?.name || me?.data?.name || me?.subreddit?.display_name || "";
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
  if (parsed.flags.version) { console.log(packageJson.version); process.exit(0); }
  if (!cmd || cmd === "help" || parsed.flags.help) { console.log(HELP); process.exit(0); }
  const c = cfg(parsed.flags);

  try {
    if (cmd === "safety") {
      const status = await safetySnapshot(c.safety);
      return done(parsed, {
        success: true,
        message: status.blockedUntil
          ? `circuit open until ${status.blockedUntil}`
          : `${status.requests}/${status.dailyLimit} requests used today`,
        ...status,
      });
    }

    if (cmd === "whoami" || cmd === "check") {
      const auth = await resolveAuth(c);
      const me = await redditApi(auth, "GET", "/api/v1/me");
      const user = accountName(me);
      if (!user) throw new Error("login check failed: could not read account name");
      return done(parsed, { success: true, message: `logged in as u/${user}`, user, auth: auth.kind, source: auth.source || "OAuth" });
    }

    if (cmd === "comment" || cmd === "reply") {
      const target = parsed._[1];
      if (!target) throw new Error("usage: slash-reddit comment <post-or-comment> <text>");
      const text = await readBody(parsed, 2);
      if (!text) throw new Error("empty body (pass <text> or --file)");
      if (!parsed.flags.confirm) {
        throw new Error("Refusing Reddit write without explicit --confirm.");
      }
      const auth = await resolveAuth(c);
      const thing = resolveThing(target);
      const r = await redditApi(auth, "POST", "/api/comment", { thing_id: thing, text, api_type: "json" });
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
      const form = { sr: sub.replace(/^r\//, ""), title, api_type: "json" };
      if (parsed.flags.url) { form.kind = "link"; form.url = parsed.flags.url; }
      else { form.kind = "self"; form.text = parsed.flags.text || (await readBody(parsed, 99)) || ""; }
      if (!parsed.flags.confirm) {
        throw new Error("Refusing Reddit write without explicit --confirm.");
      }
      const auth = await resolveAuth(c);
      const r = await redditApi(auth, "POST", "/api/submit", form);
      const errs = r?.json?.errors || [];
      if (errs.length) throw new Error(String(errs[0]));
      const url = r?.json?.data?.url || "";
      return done(parsed, { success: true, message: "post submitted", url });
    }

    if (cmd === "search") {
      const query = parsed._.slice(1).join(" ").trim();
      if (!query) throw new Error("usage: slash-reddit search <query> [--subreddit r] [--count n]");
      const auth = await resolveAuth(c);
      const { items, cached } = await redditSearch(auth, {
        query,
        subreddit: parsed.flags.subreddit || parsed.flags.sr || "",
        count: parsed.flags.count || parsed.flags.limit || 25,
        sort: parsed.flags.sort || "new",
        time: parsed.flags.time || parsed.flags.t || "week",
      });
      return done(parsed, {
        success: true,
        message: `${items.length} results${cached ? " (cached)" : ""}`,
        items,
        total: items.length,
        cached,
      });
    }

    if (cmd === "read") {
      const target = parsed._[1];
      if (!target) throw new Error("usage: slash-reddit read <post>");
      const auth = await resolveAuth(c);
      const thing = resolveThing(target);
      const r = await redditApi(auth, "GET", `/api/info?id=${thing}`);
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
