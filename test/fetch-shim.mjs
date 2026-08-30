import { appendFileSync } from "node:fs";

globalThis.fetch = async (url, init = {}) => {
  appendFileSync(
    process.env.FETCH_LOG,
    `${JSON.stringify({ url: String(url), method: init.method || "GET", headers: init.headers })}\n`,
  );
  return new Response(JSON.stringify({
    web: {
      results: [{
        title: "Looking for a CRM : r/SaaS",
        description: "Need a simple option",
        url: "https://www.reddit.com/r/SaaS/comments/safe1/looking_for_a_crm/",
        page_age: "2026-08-29T12:00:00Z",
      }],
    },
  }), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "x-ratelimit-remaining": "1, 999",
      "x-ratelimit-reset": "1, 1000",
    },
  });
};
