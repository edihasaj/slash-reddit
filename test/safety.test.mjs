import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, beforeEach } from "node:test";

import {
  RedditSafetyError,
  getCachedSearch,
  getCachedToken,
  observeResponse,
  reserveRequest,
  safetyConfig,
  setCachedSearch,
  setCachedToken,
  tokenKey,
} from "../safety.mjs";

const TEMP_DIR = mkdtempSync(join(tmpdir(), "slash-reddit-safety-test-"));
const STATE_PATH = join(TEMP_DIR, "state.json");
after(() => rmSync(TEMP_DIR, { recursive: true, force: true }));
beforeEach(() => rmSync(STATE_PATH, { force: true }));

function config(extra = {}) {
  return {
    ...safetyConfig({
      REDDIT_STATE_PATH: STATE_PATH,
      REDDIT_DAILY_REQUEST_LIMIT: "1",
      REDDIT_MIN_REQUEST_INTERVAL_MS: "1",
      REDDIT_SEARCH_CACHE_TTL_SECONDS: "60",
    }),
    ...extra,
  };
}

test("shared daily budget fails closed", async () => {
  await reserveRequest(config(), 1_000);
  await assert.rejects(
    reserveRequest(config(), 1_001),
    (error) => error instanceof RedditSafetyError && /budget exhausted/i.test(error.message),
  );
  assert.equal(statSync(STATE_PATH).mode & 0o777, 0o600);
});

test("429 opens a shared circuit using provider reset headers", async () => {
  const headers = new Map([
    ["retry-after", "120"],
    ["x-ratelimit-reset", "60"],
  ]);
  await observeResponse(config({ dailyLimit: 10 }), {
    status: 429,
    headers: { get: (name) => headers.get(name) || null },
  }, 2_000);

  await assert.rejects(
    reserveRequest(config({ dailyLimit: 10 }), 2_001),
    (error) => error instanceof RedditSafetyError && /circuit open/i.test(error.message),
  );
});

test("successful responses without rate headers do not open the circuit", async () => {
  const cfg = config({ dailyLimit: 10 });
  await observeResponse(cfg, {
    status: 200,
    headers: { get: () => null },
  }, 2_500);

  await reserveRequest(cfg, 2_501);
});

test("search cache is shared without consuming a request", async () => {
  const cfg = config({ dailyLimit: 10 });
  await setCachedSearch(cfg, "query", [{ id: "one" }], 3_000);

  assert.deepEqual(await getCachedSearch(cfg, "query", 3_001), [{ id: "one" }]);
});

test("OAuth token cache avoids repeated login requests", async () => {
  const cfg = config({ dailyLimit: 10 });
  const key = tokenKey("client", "user");
  await setCachedToken(cfg, key, "token", 3_600, 4_000);

  assert.equal(await getCachedToken(cfg, key, 4_001), "token");
});

test("corrupt safety state fails closed instead of resetting quotas", async () => {
  writeFileSync(STATE_PATH, "not json", { mode: 0o600 });

  await assert.rejects(
    reserveRequest(config(), 5_000),
    (error) => error instanceof RedditSafetyError && /refusing to reset quotas/i.test(error.message),
  );
});
