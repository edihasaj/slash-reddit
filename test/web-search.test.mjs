import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

import {
  normalizeBraveResults,
  publicRedditSearch,
  webSearchSnapshot,
} from "../web-search.mjs";

const TEMP_DIR = mkdtempSync(join(tmpdir(), "slash-reddit-web-test-"));
after(() => rmSync(TEMP_DIR, { recursive: true, force: true }));

function env(name, extra = {}) {
  return {
    BRAVE_API_KEY: "key",
    BRAVE_REDDIT_STATE_PATH: join(TEMP_DIR, `${name}.json`),
    BRAVE_REDDIT_DAILY_REQUEST_LIMIT: "10",
    BRAVE_REDDIT_MIN_REQUEST_INTERVAL_MS: "1",
    ...extra,
  };
}

function response(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

test("normalizes only Reddit threads and comments", () => {
  const items = normalizeBraveResults([
    {
      title: "Thread",
      description: "A &amp; B",
      url: "https://www.reddit.com/r/macapps/comments/post1/thread/",
    },
    {
      title: "Comment",
      description: "Need this",
      url: "https://old.reddit.com/r/macapps/comments/post1/thread/comment1/",
    },
    { title: "Other", url: "https://example.com/not-reddit" },
  ]);

  assert.equal(items.length, 2);
  assert.equal(items[0].fullname, "t3_post1");
  assert.equal(items[0].body, "A & B");
  assert.equal(items[1].fullname, "t1_comment1");
});

test("combines distinct extra snippets for richer result context", () => {
  const [item] = normalizeBraveResults([{
    title: "Need a local autocomplete app",
    description: "The cloud option is too slow.",
    extra_snippets: [
      "I need this to work across Mac apps.",
      "The cloud option is too slow.",
      "Typed text cannot leave my device &amp; must stay private.",
    ],
    url: "https://www.reddit.com/r/macapps/comments/context1/thread/",
  }]);

  assert.equal(
    item.body,
    "The cloud option is too slow. I need this to work across Mac apps. " +
      "Typed text cannot leave my device & must stay private.",
  );
  assert.equal(item.body_provenance, "brave_snippets");
  assert.equal(item.body_chars, item.body.length);
});

test("normalizes indexed dates to epoch seconds", () => {
  const [item] = normalizeBraveResults([{
    title: "Fresh thread",
    description: "Any good CRM?",
    url: "https://www.reddit.com/r/SaaS/comments/fresh1/fresh_thread/",
    page_age: "2026-08-30T10:00:00.000Z",
  }]);

  assert.equal(item.created_utc, 1788084000);
});

test("search requires Brave credentials before network access", async () => {
  let calls = 0;
  await assert.rejects(
    publicRedditSearch(
      { query: "crm" },
      { env: {}, fetchImpl: async () => { calls += 1; } },
    ),
    /BRAVE_API_KEY is required/,
  );
  assert.equal(calls, 0);
});

test("default search does not persist results without storage permission", async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    assert.equal(new URL(url).searchParams.get("extra_snippets"), "true");
    return response({ web: { results: [] } });
  };
  const options = { env: env("no-storage"), fetchImpl };

  await publicRedditSearch({ query: "crm" }, options);
  await publicRedditSearch({ query: "crm" }, options);

  assert.equal(calls, 2);
});

test("unsupported extra snippets fall back without consuming another local slot", async () => {
  const calls = [];
  const fallbackEnv = env("extra-snippets-fallback");
  const result = await publicRedditSearch(
    { query: "crm" },
    {
      env: fallbackEnv,
      fetchImpl: async (url) => {
        calls.push(new URL(url).searchParams.get("extra_snippets"));
        if (calls.length === 1) return response({ error: "unsupported" }, 422);
        return response({
          web: {
            results: [{
              title: "Need a CRM",
              description: "Need shared notes",
              url: "https://www.reddit.com/r/SaaS/comments/fallback/thread/",
            }],
          },
        });
      },
    },
  );

  assert.deepEqual(calls, ["true", null]);
  assert.equal(result.items.length, 1);
  assert.equal((await webSearchSnapshot(fallbackEnv)).requests, 1);
});

test("Brave 429 opens the shared web-search circuit", async () => {
  let calls = 0;
  const options = {
    env: env("rate-limit"),
    fetchImpl: async () => {
      calls += 1;
      return response(
        { error: "rate limited" },
        429,
        { "x-ratelimit-remaining": "0, 10", "x-ratelimit-reset": "5, 1000" },
      );
    },
  };

  await assert.rejects(publicRedditSearch({ query: "crm" }, options), /retry after 5s/i);
  await assert.rejects(publicRedditSearch({ query: "crm" }, options), /circuit open/i);
  assert.equal(calls, 1);
});
