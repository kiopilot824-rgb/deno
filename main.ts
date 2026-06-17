// ─── Config ───────────────────────────────────────────────────────────────
const TARGET_HOST = Deno.env.get("TARGET_HOST") ?? "kiopilot.qzz.io";
const TARGET_PORT = Deno.env.get("TARGET_PORT") ?? "5632";
const TARGET_PATH = Deno.env.get("TARGET_PATH") ?? "/pilot";
const TARGET_TLS  = Deno.env.get("TARGET_TLS") === "true";

const TARGET_ORIGIN = `${TARGET_TLS ? "https" : "http"}://${TARGET_HOST}:${TARGET_PORT}`;

// ─── XHTTP (SplitHTTP) Proxy ──────────────────────────────────────────────
// XHTTP uses chunked HTTP/1.1 or HTTP/2 streams instead of WebSocket.
// Upload   → POST  with streaming body  (client → VPS)
// Download → GET   with chunked response (VPS → client)

async function handleXHTTP(req: Request): Promise<Response> {
  const url = new URL(req.url);

  // Build target URL — keep query params (XHTTP uses ?uuid= etc.)
  const targetURL = `${TARGET_ORIGIN}${TARGET_PATH}${url.search}`;

  const headers = new Headers(req.headers);
  headers.set("host", `${TARGET_HOST}:${TARGET_PORT}`);
  // Strip Deno Deploy / edge headers that confuse Xray
  headers.delete("x-forwarded-for");
  headers.delete("x-forwarded-proto");
  headers.delete("cf-connecting-ip");

  try {
    const upstream = await fetch(targetURL, {
      method:  req.method,
      headers,
      body:    req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
      // @ts-ignore — Deno supports this, TypeScript types may lag
      duplex: "half",
    });

    // Stream response back — crucial for chunked download leg of XHTTP
    return new Response(upstream.body, {
      status:  upstream.status,
      headers: upstream.headers,
    });
  } catch (err) {
    console.error("[proxy] upstream error:", err);
    return new Response("Bad Gateway", { status: 502 });
  }
}

// ─── Health check ─────────────────────────────────────────────────────────
function handleHealth(): Response {
  return new Response(JSON.stringify({ ok: true, ts: Date.now() }), {
    headers: { "content-type": "application/json" },
  });
}

// ─── Router ───────────────────────────────────────────────────────────────
async function handler(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);

  // Health check endpoint
  if (pathname === "/health") return handleHealth();

  // All other paths → proxy to VPS
  return handleXHTTP(req);
}

// ─── Start ────────────────────────────────────────────────────────────────
console.log(`[proxy] XHTTP proxy starting...`);
console.log(`[proxy] Target: ${TARGET_ORIGIN}${TARGET_PATH}`);

Deno.serve({ port: 8000 }, handler);
