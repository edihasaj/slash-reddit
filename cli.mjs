#!/usr/bin/env node
// slash-reddit — Edi's local Reddit CLI. Comment / reply / submit / read.
// Uses Reddit script-app OAuth by default. Browser cookies require an explicit
// interactive opt-in and must never be used by schedulers or bridge services.

import { getCookies } from "sweet-cookie-local";

const REDDIT_URL = "https://www.reddit.com/";
const REDDIT_ORIGINS = ["https://www.reddit.com/", "https://old.reddit.com/"];
const REDDIT_COOKIE_NAMES = ["reddit_session", "token_v2", "csrf_token", "loid", "edgebucket"];
const DEFAULT_COOKIE_TIMEOUT_MS = 30_000;

const HELP = `slash-reddit — comment on and post to Reddit from the command line

Usage:
  slash-reddit comment <target> <text>    Comment on a post or reply to a comment
  slash-reddit comment <target> --file f  Read the body from a file
  slash-reddit submit <subreddit> --title <t> [--text <body> | --url <link>]
  slash-reddit search <query> [--subreddit r] [--count n]
  slash-reddit read <target>              Show a post (title + body)
  slash-reddit whoami                     Show the logged-in account
  slash-reddit check                      Verify credentials / login

<target> can be a Reddit URL, a t3_<id> (post) / t1_<id> (comment), or a bare
post id. Comment URLs reply to that comment; post URLs comment on the post.

Auth:
  Default: Reddit "script" app with REDDIT_CLIENT_ID/SECRET/USERNAME/PASSWORD
  Manual only: browser cookies with --allow-cookie-auth

Options:
  --file <path>             Read body text from a file
  --title <t>               Title (submit)
  --text <s>                Self-post body (submit)
  --url <u>                 Link URL (submit)
  --count <n>               Result count (search)
  --subreddit <name>        Restrict search to subreddit
  --sort <new|relevance>    Search sort (default: new)
  --time <day|week|month>   Search time window (default: week)
  --cookie <header>         Reddit Cookie header
  --reddit-session <value>  reddit_session cookie value
  --cookie-source <name>    safari | chrome | edge | firefox (repeatable)
  --chrome-profile <name>   Chrome profile name/path
  --edge-profile <name>     Edge profile name/path
  --firefox-profile <name>  Firefox profile name/path
  --allow-cookie-auth       Explicitly allow one manual browser-cookie command
  --json                    Machine-readable JSON output

Examples:
  slash-reddit comment https://www.reddit.com/r/SaaS/comments/abc123/title/ "Nice, have you tried…"
  slash-reddit submit SideProject --title "I built X" --text "Long story…"
  slash-reddit search "looking for a crm" --subreddit SaaS --count 10 --json
`;

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (key === "json" || key === "help" || key === "allow-cookie-auth") {
        out.flags[key] = true;
      }
      else if (key === "cookie-source") {
        const value = argv[++i];
        if (!out.flags[key]) out.flags[key] = [];
        out.flags[key].push(value);
      } else out.flags[key] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

function env(name) {
  const value = process.env[name];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function cfg(flags) {
  const username = flags.username || env("REDDIT_USERNAME");
  return {
    clientId: flags["client-id"] || env("REDDIT_CLIENT_ID"),
    clientSecret: flags["client-secret"] || env("REDDIT_CLIENT_SECRET"),
    username,
    password: flags.password || env("REDDIT_PASSWORD"),
    ua: env("REDDIT_USER_AGENT") || `slash-reddit/0.1 by u_${username || "anon"}`,
    cookie: flags.cookie || env("REDDIT_COOKIE_HEADER") || env("REDDIT_COOKIE"),
    redditSession: flags["reddit-session"] || env("REDDIT_SESSION") || env("REDDIT_REDDIT_SESSION"),
    cookieSource: flags["cookie-source"],
    chromeProfile: flags["chrome-profile"] || env("REDDIT_CHROME_PROFILE"),
    edgeProfile: flags["edge-profile"] || env("REDDIT_EDGE_PROFILE"),
    firefoxProfile: flags["firefox-profile"] || env("REDDIT_FIREFOX_PROFILE"),
    allowCookieAuth: flags["allow-cookie-auth"] === true,
    cookieTimeoutMs: Number(flags["cookie-timeout-ms"] || env("REDDIT_COOKIE_TIMEOUT_MS") || DEFAULT_COOKIE_TIMEOUT_MS),
    token: "",
  };
}

function hasOAuthCreds(c) {
  return Boolean(c.clientId && c.clientSecret && c.username && c.password);
}

async function login(c) {
  if (!c.clientId || !c.clientSecret || !c.username || !c.password) {
    throw new Error("Missing OAuth credentials. Need REDDIT_CLIENT_ID/SECRET/USERNAME/PASSWORD.");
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
  return { kind: "oauth", token: c.token, ua: c.ua };
}

function cookieHeaderFromSession(value) {
  return value ? `reddit_session=${value}` : "";
}

function normalizeSource(source) {
  if (["safari", "chrome", "edge", "firefox"].includes(source)) return source;
  return "";
}

function sources(flagsValue) {
  const requested = Array.isArray(flagsValue) ? flagsValue : flagsValue ? [flagsValue] : [];
  const normalized = requested.map(normalizeSource).filter(Boolean);
  return normalized.length ? normalized : ["safari", "chrome", "edge", "firefox"];
}

function labelForSource(source, profile) {
  if (source === "safari") return "Safari";
  if (source === "chrome") return profile ? `Chrome profile "${profile}"` : "Chrome default profile";
  if (source === "edge") return profile ? `Edge profile "${profile}"` : "Edge default profile";
  return profile ? `Firefox profile "${profile}"` : "Firefox default profile";
}

function pickCookies(cookies) {
  const byName = new Map();
  for (const cookie of cookies) {
    if (!cookie?.name || typeof cookie.value !== "string" || !cookie.value) continue;
    if (!REDDIT_COOKIE_NAMES.includes(cookie.name)) continue;
    byName.set(cookie.name, cookie.value);
  }
  if (!byName.has("reddit_session")) return "";
  return [...byName.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function resolveCookieAuth(c) {
  if (c.cookie || c.redditSession) {
    return {
      kind: "cookie",
      cookieHeader: c.cookie || cookieHeaderFromSession(c.redditSession),
      ua: c.ua,
      source: c.cookie ? "Cookie header" : "reddit_session",
      modhash: "",
    };
  }

  const warnings = [];
  for (const source of sources(c.cookieSource)) {
    const profile = source === "firefox" ? c.firefoxProfile : source === "edge" ? c.edgeProfile : c.chromeProfile;
    const { cookies, warnings: providerWarnings } = await getCookies({
      url: REDDIT_URL,
      origins: REDDIT_ORIGINS,
      names: [...REDDIT_COOKIE_NAMES],
      browsers: [source],
      mode: "merge",
      chromeProfile: source === "chrome" ? c.chromeProfile : undefined,
      edgeProfile: source === "edge" ? c.edgeProfile : undefined,
      firefoxProfile: source === "firefox" ? c.firefoxProfile : undefined,
      timeoutMs: Number.isFinite(c.cookieTimeoutMs) && c.cookieTimeoutMs > 0 ? c.cookieTimeoutMs : DEFAULT_COOKIE_TIMEOUT_MS,
    });
    warnings.push(...providerWarnings);
    const cookieHeader = pickCookies(cookies);
    if (cookieHeader) {
      return { kind: "cookie", cookieHeader, ua: c.ua, source: labelForSource(source, profile), modhash: "" };
    }
  }

  throw new Error([
    "Missing Reddit auth.",
    "Login to reddit.com in Safari/Chrome/Edge/Firefox, or set REDDIT_COOKIE_HEADER / REDDIT_SESSION.",
    "OAuth is still supported with REDDIT_CLIENT_ID/SECRET/USERNAME/PASSWORD.",
    ...warnings.slice(0, 3),
  ].join(" "));
}

async function resolveAuth(c) {
  if (hasOAuthCreds(c)) return login(c);
  if (!c.allowCookieAuth) {
    throw new Error(
      "Browser-cookie Reddit auth is disabled by default. Configure approved OAuth " +
      "credentials, or pass --allow-cookie-auth for one explicit manual command."
    );
  }
  return resolveCookieAuth(c);
}

async function oauth(auth, method, path, form) {
  const init = { method, headers: { authorization: `Bearer ${auth.token}`, "user-agent": auth.ua } };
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

function cookiePath(path) {
  if (path === "/api/v1/me") return "/api/me.json";
  if (path.startsWith("/api/info?")) return `/api/info.json?${path.split("?")[1]}`;
  return path;
}

async function cookieApi(auth, method, path, form) {
  const url = `https://www.reddit.com${cookiePath(path)}`;
  const headers = {
    accept: "application/json",
    cookie: auth.cookieHeader,
    "user-agent": auth.ua,
    referer: "https://www.reddit.com/",
    origin: "https://www.reddit.com",
  };
  let body;
  if (form) {
    const payload = { ...form };
    if (method !== "GET" && !payload.uh) {
      const modhash = await cookieModhash(auth);
      if (modhash) payload.uh = modhash;
    }
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(payload);
  }
  const res = await fetch(url, { method, headers, body });
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = undefined; }
  if (!res.ok) throw new Error(`${res.status}: ${(j && (j.message || j.error)) || text.slice(0, 200)}`);
  return j ?? {};
}

async function cookieModhash(auth) {
  if (auth.modhash) return auth.modhash;
  const me = await cookieApi({ ...auth, modhash: "skip" }, "GET", "/api/v1/me");
  auth.modhash = me?.data?.modhash || me?.modhash || "";
  return auth.modhash;
}

async function redditApi(auth, method, path, form) {
  if (auth.kind === "oauth") return oauth(auth, method, path, form);
  return cookieApi(auth, method, path, form);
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
  const url = auth.kind === "oauth"
    ? `https://oauth.reddit.com${path}?${params}`
    : `https://www.reddit.com${path}.json?${params}`;
  const headers = auth.kind === "oauth"
    ? { authorization: `Bearer ${auth.token}`, "user-agent": auth.ua }
    : {
        accept: "application/json",
        cookie: auth.cookieHeader,
        "user-agent": auth.ua,
        referer: "https://www.reddit.com/",
      };
  const res = await fetch(url, { headers });
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = undefined; }
  if (!res.ok) throw new Error(`${res.status}: ${(j && (j.message || j.error)) || text.slice(0, 200)}`);
  const children = j?.data?.children || [];
  return children.map((child) => {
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
  if (!cmd || cmd === "help" || parsed.flags.help) { console.log(HELP); process.exit(0); }
  const c = cfg(parsed.flags);

  try {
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
      const auth = await resolveAuth(c);
      const form = { sr: sub.replace(/^r\//, ""), title, api_type: "json" };
      if (parsed.flags.url) { form.kind = "link"; form.url = parsed.flags.url; }
      else { form.kind = "self"; form.text = parsed.flags.text || (await readBody(parsed, 99)) || ""; }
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
      const items = await redditSearch(auth, {
        query,
        subreddit: parsed.flags.subreddit || parsed.flags.sr || "",
        count: parsed.flags.count || parsed.flags.limit || 25,
        sort: parsed.flags.sort || "new",
        time: parsed.flags.time || parsed.flags.t || "week",
      });
      return done(parsed, { success: true, message: `${items.length} results`, items, total: items.length });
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
