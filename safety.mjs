import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rmdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const LOCK_WAIT_MS = 50;
const LOCK_TIMEOUT_MS = 5_000;

export class RedditSafetyError extends Error {}

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function safetyConfig(env = process.env) {
  const cacheRoot = env.XDG_CACHE_HOME || join(homedir(), "Library", "Caches");
  return {
    statePath: env.REDDIT_STATE_PATH || join(cacheRoot, "slash-reddit", "state.json"),
    dailyLimit: positiveInt(env.REDDIT_DAILY_REQUEST_LIMIT, 200),
    minIntervalMs: positiveInt(env.REDDIT_MIN_REQUEST_INTERVAL_MS, 5_000),
    cacheTtlMs: positiveInt(env.REDDIT_SEARCH_CACHE_TTL_SECONDS, 900) * 1_000,
    enforcementBlockMs: positiveInt(env.REDDIT_ENFORCEMENT_BLOCK_SECONDS, 86_400) * 1_000,
  };
}

function emptyState() {
  return {
    day: "",
    requests: 0,
    lastRequestAt: 0,
    blockedUntil: 0,
    blockedReason: "",
    cache: {},
    tokens: {},
  };
}

function dayFor(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireLock(lockPath) {
  const started = Date.now();
  while (true) {
    try {
      await mkdir(lockPath, { mode: 0o700 });
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started >= LOCK_TIMEOUT_MS) {
        throw new RedditSafetyError("Reddit safety state is busy; try again shortly.");
      }
      await sleep(LOCK_WAIT_MS);
    }
  }
}

async function readState(path) {
  try {
    return { ...emptyState(), ...JSON.parse(await readFile(path, "utf8")) };
  } catch (error) {
    if (error?.code === "ENOENT") return emptyState();
    if (error instanceof SyntaxError) {
      throw new RedditSafetyError(
        `Reddit safety state is invalid at ${path}; refusing to reset quotas automatically.`,
      );
    }
    throw error;
  }
}

function prune(state, now) {
  state.cache = Object.fromEntries(
    Object.entries(state.cache || {}).filter(([, item]) => Number(item?.expiresAt || 0) > now),
  );
  state.tokens = Object.fromEntries(
    Object.entries(state.tokens || {}).filter(([, item]) => Number(item?.expiresAt || 0) > now),
  );
}

async function withState(config, mutate) {
  await mkdir(dirname(config.statePath), { recursive: true, mode: 0o700 });
  const lockPath = `${config.statePath}.lock`;
  await acquireLock(lockPath);
  try {
    const state = await readState(config.statePath);
    const result = await mutate(state);
    const tempPath = `${config.statePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    await rename(tempPath, config.statePath);
    return result;
  } finally {
    await rmdir(lockPath).catch(() => {});
  }
}

export async function reserveRequest(config, now = Date.now()) {
  const waitMs = await withState(config, (state) => {
    prune(state, now);
    const today = dayFor(now);
    if (state.day !== today) {
      state.day = today;
      state.requests = 0;
    }
    if (Number(state.blockedUntil || 0) > now) {
      throw new RedditSafetyError(
        `Reddit circuit open until ${new Date(state.blockedUntil).toISOString()}: ` +
        `${state.blockedReason || "provider enforcement response"}`,
      );
    }
    if (Number(state.requests || 0) >= config.dailyLimit) {
      throw new RedditSafetyError(
        `Reddit daily request budget exhausted (${config.dailyLimit}); try tomorrow.`,
      );
    }
    const wait = Math.max(0, Number(state.lastRequestAt || 0) + config.minIntervalMs - now);
    state.lastRequestAt = now + wait;
    state.requests = Number(state.requests || 0) + 1;
    return wait;
  });
  if (waitMs > 0) await sleep(waitMs);
}

function retryAfterMs(headers, fallback) {
  const raw = headers?.get?.("retry-after");
  if (!raw) return fallback;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(1, seconds) * 1_000;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(1_000, date - Date.now()) : fallback;
}

function numericHeader(headers, name) {
  const raw = headers?.get?.(name);
  if (raw === null || raw === undefined || raw === "") return Number.NaN;
  return Number(raw);
}

export async function observeResponse(config, response, now = Date.now()) {
  const status = Number(response?.status || 0);
  const remaining = numericHeader(response?.headers, "x-ratelimit-remaining");
  const resetSeconds = numericHeader(response?.headers, "x-ratelimit-reset");
  let blockMs = 0;
  let reason = "";
  if ([401, 403].includes(status)) {
    blockMs = config.enforcementBlockMs;
    reason = `HTTP ${status}`;
  } else if (status === 429) {
    const resetMs = Number.isFinite(resetSeconds) ? Math.max(1, resetSeconds) * 1_000 : 0;
    blockMs = Math.max(retryAfterMs(response.headers, 60 * 60_000), resetMs);
    reason = "HTTP 429";
  } else if (Number.isFinite(remaining) && remaining <= 0) {
    blockMs = Number.isFinite(resetSeconds) ? Math.max(1, resetSeconds) * 1_000 : 60 * 60_000;
    reason = "Reddit rate limit exhausted";
  }
  if (!blockMs) return;
  await blockRequests(config, reason, blockMs, now);
}

export async function blockRequests(config, reason, blockMs, now = Date.now()) {
  await withState(config, (state) => {
    state.blockedUntil = Math.max(Number(state.blockedUntil || 0), now + blockMs);
    state.blockedReason = reason;
  });
}

export function tokenKey(clientId, username) {
  return createHash("sha256").update(`${clientId}\0${username}`).digest("hex");
}

export async function getCachedToken(config, key, now = Date.now()) {
  return withState(config, (state) => {
    prune(state, now);
    return state.tokens?.[key]?.token || "";
  });
}

export async function setCachedToken(config, key, token, expiresIn, now = Date.now()) {
  await withState(config, (state) => {
    prune(state, now);
    state.tokens[key] = {
      token,
      expiresAt: now + Math.max(60, Number(expiresIn || 3_600) - 60) * 1_000,
    };
  });
}

export async function getCachedSearch(config, key, now = Date.now()) {
  return withState(config, (state) => {
    prune(state, now);
    return state.cache?.[key]?.value ?? null;
  });
}

export async function setCachedSearch(config, key, value, now = Date.now()) {
  await withState(config, (state) => {
    prune(state, now);
    state.cache[key] = { value, expiresAt: now + config.cacheTtlMs };
    const entries = Object.entries(state.cache);
    if (entries.length > 100) {
      entries.sort(([, a], [, b]) => Number(b.expiresAt) - Number(a.expiresAt));
      state.cache = Object.fromEntries(entries.slice(0, 100));
    }
  });
}

export async function safetySnapshot(config, now = Date.now()) {
  return withState(config, (state) => {
    prune(state, now);
    const today = dayFor(now);
    return {
      day: today,
      requests: state.day === today ? Number(state.requests || 0) : 0,
      dailyLimit: config.dailyLimit,
      blockedUntil: Number(state.blockedUntil || 0)
        ? new Date(state.blockedUntil).toISOString()
        : "",
      blockedReason: state.blockedReason || "",
      cachedSearches: Object.keys(state.cache || {}).length,
      cachedTokens: Object.keys(state.tokens || {}).length,
      statePath: config.statePath,
    };
  });
}
