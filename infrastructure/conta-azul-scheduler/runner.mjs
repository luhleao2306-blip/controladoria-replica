const endpoint = "http://127.0.0.1:5175/api/integrations/conta-azul/scheduler";

export default {
  async fetch(request) {
    if (request.url !== endpoint || request.method !== "POST") return new Response("Not found", { status: 404 });
    const headers = new Headers({ "content-type": "application/json" });
    for (const name of ["x-sync-timestamp", "x-sync-nonce", "x-sync-signature"]) {
      const value = request.headers.get(name);
      if (!value || value.length > 80) return new Response("Unauthorized", { status: 401 });
      headers.set(name, value);
    }
    const reader = request.body?.getReader();
    if (!reader) return new Response("Bad request", { status: 400 });
    const chunks = []; let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 256) { await reader.cancel(); return new Response("Too large", { status: 413 }); }
      chunks.push(value);
    }
    const body = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
    const response = await fetch(endpoint, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(110_000) });
    const resultHeaders = new Headers({ "content-type": response.headers.get("content-type") ?? "application/json", "cache-control": "no-store" });
    resultHeaders.set("x-somus-runner-colo", request.cf?.colo ?? "unavailable");
    return new Response(response.body, { status: response.status, headers: resultHeaders });
  },
};
