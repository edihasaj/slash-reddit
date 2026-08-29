import { appendFileSync } from "node:fs";

globalThis.fetch = async (url, init = {}) => {
  appendFileSync(
    process.env.FETCH_LOG,
    `${JSON.stringify({ url: String(url), method: init.method || "GET", headers: init.headers })}\n`,
  );
  if (String(url).endsWith("/api/v1/access_token")) {
    return new Response(JSON.stringify({ access_token: "approved-token", expires_in: 3600 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response(JSON.stringify({
    data: {
      children: [{
        data: {
          id: "safe1",
          name: "t3_safe1",
          subreddit: "SaaS",
          title: "Looking for a CRM",
          selftext: "Need a simple option",
          author: "buyer",
          permalink: "/r/SaaS/comments/safe1/looking_for_a_crm/",
        },
      }],
    },
  }), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "x-ratelimit-remaining": "199",
      "x-ratelimit-reset": "60",
    },
  });
};
