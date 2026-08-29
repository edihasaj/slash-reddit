import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const CLI = fileURLToPath(new URL("../cli.mjs", import.meta.url));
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

test("browser-cookie auth is fail-closed without explicit manual opt-in", () => {
  const env = { ...process.env };
  for (const key of REDDIT_AUTH_KEYS) delete env[key];

  const result = spawnSync(process.execPath, [CLI, "check", "--json"], {
    encoding: "utf8",
    env,
  });

  assert.equal(result.status, 1);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.success, false);
  assert.match(payload.error, /browser-cookie Reddit auth is disabled by default/i);
});
