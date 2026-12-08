const endpoint = "http://127.0.0.1:5175/api/integrations/conta-azul/scheduler";
const path = new URL(endpoint).pathname;
const encoder = new TextEncoder();

async function tick(env, company) {
  if (typeof env.SYNC_SECRET !== "string" || env.SYNC_SECRET.length < 64) throw new Error("missing_scheduler_secret");
  if (!env.REGIONAL_RUNNER?.fetch) throw new Error("missing_regional_runner");
  const timestamp = String(Date.now()), nonce = crypto.randomUUID();
  const body = JSON.stringify({ company, action: "step" });
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.SYNC_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}\n${nonce}\nPOST\n${path}\n${body}`));
  const signature = Array.from(new Uint8Array(signed), n => n.toString(16).padStart(2, "0")).join("");
  const response = await env.REGIONAL_RUNNER.fetch(endpoint, { method: "POST", redirect: "manual", headers: {
    "content-type": "application/json", "x-sync-timestamp": timestamp, "x-sync-nonce": nonce, "x-sync-signature": signature,
  }, body, signal: AbortSignal.timeout(110_000) });
  if (!response.ok) throw new Error(`scheduler_http_${response.status}`);
  const result = await response.json();
  console.info(JSON.stringify({ company, status: result.status, phase: result.phase ?? null,
    placement: response.headers.get("cf-placement") ?? response.headers.get("x-somus-runner-colo") }));
  return result;
}

export default {
  async fetch() { return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } }); },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      let failed = false;
      const companies = ["w2", "somus", ...(env.LIE_SYNC_ENABLED === "true" ? ["lie"] : []),
        ...(env.LIE_DESIGN_SYNC_ENABLED === "true" ? ["lie-design"] : []),
        ...(env.D61_SYNC_ENABLED === "true" ? ["d61"] : [])];
      for (const company of companies) {
        try { await tick(env, company); }
        catch (error) {
          failed = true;
          const message = String(error?.message ?? "");
          const code = /^(missing_scheduler_secret|missing_regional_runner|scheduler_http_\d{3})$/.test(message) ? message
            : /AbortSignal|timeout.*function/.test(message) ? "timeout_api_unavailable"
            : /Illegal invocation/.test(message) ? "illegal_invocation"
            : /crypto|subtle|importKey/.test(message) ? "crypto_api_unavailable"
            : /fetch|network|connection/i.test(message) ? "network_error"
            : error?.name === "TypeError" ? "runtime_type_error" : "request_failed";
          console.error(JSON.stringify({ company, status: "failed", code }));
        }
      }
      if (failed) throw new Error("financial_sync_failed");
    })());
  },
};
