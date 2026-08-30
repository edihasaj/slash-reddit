import { homedir } from "node:os";
import { join } from "node:path";

import {
  blockRequests,
  getCachedSearch,
  reserveRequest,
  safetySnapshot,
  setCachedSearch,
} from "./safety.mjs";

const BRAVE_SEARCH_URL = "https://api.search.brave.com/res/v1/web/search";

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function enabled(value) {
  return ["1", "true", "yes"].includes(String(value || "").trim().toLowerCase());
}

export function webSearchConfig(env = process.env) {
  const cacheRoot = env.XDG_CACHE_HOME || join(homedir(), "Library", "Caches");
  const storageApproved = enabled(env.BRAVE_SEARCH_STORAGE_APPROVED);
  return {
    statePath: env.BRAVE_REDDIT_STATE_PATH || join(cacheRoot, "slash-reddit", "web-search.json"),
    dailyLimit: positiveInt(env.BRAVE_REDDIT_DAILY_REQUEST_LIMIT, 30),
    minIntervalMs: positiveInt(env.BRAVE_REDDIT_MIN_REQUEST_INTERVAL_MS, 1_100),
    cacheTtlMs: storageApproved
      ? positiveInt(env.BRAVE_REDDIT_CACHE_TTL_SECONDS, 86_400) * 1_000
      : 0,
    enforcementBlockMs: positiveInt(env.BRAVE_REDDIT_BLOCK_SECONDS, 3_600) * 1_000,
    storageApproved,
  };
}

function freshness(time) {
  return ({ day: "pd", week: "pw", month: "pm", year: "py" })[time] || "pw";
}

function cleanText(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function resultBody(result) {
  const snippets = [
    result.description,
    ...(Array.isArray(result.extra_snippets) ? result.extra_snippets : []),
  ];
  const unique = [];
  const seen = new Set();
  for (const value of snippets) {
    const snippet = cleanText(value);
    const key = snippet.toLocaleLowerCase();
    if (!snippet || seen.has(key)) continue;
    unique.push(snippet);
    seen.add(key);
  }
  return unique.join(" ").slice(0, 2_000).trim();
}

function redditIdentity(value) {
  try {
    const url = new URL(value);
    if (!/(^|\.)reddit\.com$/i.test(url.hostname)) return null;
    const match = /^\/r\/([^/]+)\/comments\/([a-z0-9]+)(?:\/[^/]+\/([a-z0-9]+))?/i.exec(
      url.pathname,
    );
    if (!match) return null;
    return {
      subreddit: decodeURIComponent(match[1]),
      postId: match[2],
      commentId: match[3] || "",
      permalink: `https://www.reddit.com${url.pathname}`,
    };
  } catch {
    return null;
  }
}

function createdUtc(result) {
  for (const value of [result.page_age, result.age]) {
    if (!value) continue;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1_000);
  }
  return null;
}

export function normalizeBraveResults(results) {
  const items = new Map();
  for (const result of results || []) {
    const identity = redditIdentity(result.url);
    if (!identity) continue;
    const sourceId = identity.commentId || identity.postId;
    const item = {
      id: sourceId,
      fullname: `${identity.commentId ? "t1" : "t3"}_${sourceId}`,
      subreddit: identity.subreddit,
      title: cleanText(result.title),
      body: resultBody(result),
      body_provenance: "brave_snippets",
      author: "",
      score: 0,
      num_comments: 0,
      created_utc: createdUtc(result),
      url: identity.permalink,
      permalink: identity.permalink,
    };
    item.body_chars = item.body.length;
    if (!items.has(identity.permalink)) items.set(identity.permalink, item);
  }
  return [...items.values()];
}

function retryDelayMs(response) {
  const retryAfter = Number(response.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1_000;
  const remaining = String(response.headers.get("x-ratelimit-remaining") || "")
    .split(",").map((value) => Number(value.trim()));
  const resets = String(response.headers.get("x-ratelimit-reset") || "")
    .split(",").map((value) => Number(value.trim()));
  const exhausted = remaining
    .map((value, index) => value <= 0 ? resets[index] : 0)
    .filter((value) => Number.isFinite(value) && value > 0);
  return (exhausted.length ? Math.max(...exhausted) : 60) * 1_000;
}

export async function publicRedditSearch(
  { query, subreddit = "", count = 20, time = "week" },
  { env = process.env, fetchImpl = fetch } = {},
) {
  const apiKey = String(env.BRAVE_API_KEY || "").trim();
  if (!apiKey) throw new Error("BRAVE_API_KEY is required for public Reddit search.");
  const config = webSearchConfig(env);
  const scope = String(subreddit || "").replace(/^r\//i, "").trim();
  const publicQuery = `${scope ? `site:reddit.com/r/${scope}` : "site:reddit.com"} ${query}`;
  const limitedCount = Math.min(Math.max(Number(count) || 20, 1), 20);
  const cacheKey = JSON.stringify({ publicQuery, limitedCount, time });
  if (config.storageApproved) {
    const cached = await getCachedSearch(config, cacheKey);
    if (cached) return { items: cached, cached: true, via: "brave" };
  }

  await reserveRequest(config);
  const url = new URL(BRAVE_SEARCH_URL);
  url.searchParams.set("q", publicQuery);
  url.searchParams.set("count", String(limitedCount));
  url.searchParams.set("freshness", freshness(time));
  url.searchParams.set("search_lang", "en");
  url.searchParams.set("extra_snippets", "true");
  const requestOptions = {
    headers: {
      accept: "application/json",
      "x-subscription-token": apiKey,
    },
  };
  let response = await fetchImpl(url, requestOptions);
  if (response.status === 422 && url.searchParams.has("extra_snippets")) {
    url.searchParams.delete("extra_snippets");
    await new Promise((resolve) => setTimeout(resolve, config.minIntervalMs));
    response = await fetchImpl(url, requestOptions);
  }
  if (!response.ok) {
    const body = await response.text();
    const blockMs = response.status === 429
      ? retryDelayMs(response)
      : [401, 403].includes(response.status) ? config.enforcementBlockMs : 0;
    if (blockMs) await blockRequests(config, `Brave HTTP ${response.status}`, blockMs);
    const suffix = blockMs ? ` retry after ${Math.ceil(blockMs / 1_000)}s` : "";
    throw new Error(`Brave Search failed (${response.status})${suffix}: ${body.slice(0, 160)}`);
  }
  const payload = await response.json();
  const items = normalizeBraveResults(payload?.web?.results || []);
  if (config.storageApproved) await setCachedSearch(config, cacheKey, items);
  return { items, cached: false, via: "brave" };
}

export async function webSearchSnapshot(env = process.env) {
  const config = webSearchConfig(env);
  return {
    ...(await safetySnapshot(config)),
    storageApproved: config.storageApproved,
    provider: "brave",
  };
}
