import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const CLI = fileURLToPath(new URL("../cli.mjs", import.meta.url));
const FETCH_SHIM = fileURLToPath(new URL("./fetch-shim.mjs", import.meta.url));
const REDDIT_AUTH_KEYS = [
  "REDDIT_CLIENT_ID",
  "REDDIT_CLIENT_SECRET",
  "REDDIT_USERNAME",
  "REDDIT_PASSWORD",
  "REDDIT_COOKIE_HEADER",
  "REDDIT_COOKIE",
  "REDDIT_SESSION",
  "REDDIT_REDDIT_SESSION",
];
const BRAVE_KEYS = [
  "BRAVE_API_KEY",
  "BRAVE_SEARCH_STORAGE_APPROVED",
  "BRAVE_REDDIT_STATE_PATH",
];
const TEMP_DIR = mkdtempSync(join(tmpdir(), "slash-reddit-cli-test-"));
after(() => rmSync(TEMP_DIR, { recursive: true, force: true }));

function cleanEnv(extra = {}) {
  const env = {
    ...process.env,
    REDDIT_STATE_PATH: join(TEMP_DIR, "state.json"),
    BRAVE_REDDIT_STATE_PATH: join(TEMP_DIR, "web-state-default.json"),
  };
  for (const key of REDDIT_AUTH_KEYS) delete env[key];
  for (const key of BRAVE_KEYS) delete env[key];
  delete env.REDDIT_API_APPROVED;
  delete env.REDDIT_USER_AGENT;
  return {
    ...env,
    BRAVE_REDDIT_STATE_PATH: join(TEMP_DIR, "web-state-default.json"),
    ...extra,
  };
}

test("browser-cookie auth is unsupported", () => {
  const result = spawnSync(process.execPath, [CLI, "check", "--json"], {
    encoding: "utf8",
    env: cleanEnv(),
  });

  assert.equal(result.status, 1);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.success, false);
  assert.match(payload.error, /approved OAuth is required/i);
});

test("help and version are available without configuration", () => {
  const help = spawnSync(process.execPath, [CLI, "-h"], {
    encoding: "utf8",
    env: cleanEnv(),
  });
  const version = spawnSync(process.execPath, [CLI, "--version"], {
    encoding: "utf8",
    env: cleanEnv(),
  });

  assert.equal(help.status, 0);
  assert.match(help.stdout, /approved OAuth only/i);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), "0.3.1");
});

test("OAuth credentials cannot contact Reddit without explicit API approval", () => {
  const result = spawnSync(process.execPath, [CLI, "check", "--json"], {
    encoding: "utf8",
    env: cleanEnv({
      REDDIT_CLIENT_ID: "client",
      REDDIT_CLIENT_SECRET: "secret",
      REDDIT_USERNAME: "safe-user",
      REDDIT_PASSWORD: "password",
      REDDIT_USER_AGENT: "macos:com.example.slash-reddit:v1 (by /u/safe-user)",
    }),
  });

  assert.equal(result.status, 1);
  assert.match(JSON.parse(result.stdout).error, /Reddit API approval is required/i);
});

test("writes fail before authentication without explicit confirmation", () => {
  const result = spawnSync(
    process.execPath,
    [CLI, "comment", "t3_example", "Helpful reply", "--json"],
    { encoding: "utf8", env: cleanEnv() },
  );

  assert.equal(result.status, 1);
  assert.match(JSON.parse(result.stdout).error, /without explicit --confirm/i);
});

test("safety status is offline and script-friendly", () => {
  const result = spawnSync(process.execPath, [CLI, "safety", "--json"], {
    encoding: "utf8",
    env: cleanEnv(),
  });

  assert.equal(result.status, 0);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.success, true);
  assert.equal(payload.search.requests, 0);
  assert.equal(payload.search.dailyLimit, 30);
  assert.equal(payload.account.requests, 0);
  assert.equal(payload.account.dailyLimit, 200);
});

test("public Brave search is cached across CLI processes without Reddit auth", () => {
  const fetchLog = join(TEMP_DIR, "fetch.log");
  const statePath = join(TEMP_DIR, "web-state.json");
  const env = cleanEnv({
    FETCH_LOG: fetchLog,
    BRAVE_API_KEY: "brave-key",
    BRAVE_SEARCH_STORAGE_APPROVED: "1",
    BRAVE_REDDIT_STATE_PATH: statePath,
    BRAVE_REDDIT_MIN_REQUEST_INTERVAL_MS: "1",
  });
  const args = [
    "--import", FETCH_SHIM, CLI, "search", "looking for crm",
    "--subreddit", "SaaS", "--count", "5", "--json",
  ];

  const first = spawnSync(process.execPath, args, { encoding: "utf8", env });
  assert.equal(first.status, 0);
  const firstPayload = JSON.parse(first.stdout);
  assert.equal(firstPayload.cached, false);
  assert.equal(firstPayload.via, "brave");
  assert.equal(firstPayload.items[0].fullname, "t3_safe1");
  const firstCalls = readFileSync(fetchLog, "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(firstCalls.length, 1);
  assert.match(firstCalls[0].url, /^https:\/\/api\.search\.brave\.com\/res\/v1\/web\/search\?/);
  assert.match(firstCalls[0].url, /site%3Areddit\.com%2Fr%2FSaaS/);

  rmSync(fetchLog, { force: true });
  const second = spawnSync(process.execPath, args, { encoding: "utf8", env });
  assert.equal(second.status, 0);
  assert.equal(JSON.parse(second.stdout).cached, true);
  assert.equal(existsSync(fetchLog), false);
});
