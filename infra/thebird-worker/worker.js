/**
 * thebird.grudge-studio.com — COOP/COEP static host.
 *
 * Proxies an R2 bucket (binding: BIRD) and stamps the cross-origin
 * isolation headers thebird needs for OPFS + workers + fx WASM.
 *
 * Deploy:
 *   wrangler deploy
 * Bind in wrangler.toml:
 *   [[r2_buckets]]
 *   binding = "BIRD"
 *   bucket_name = "thebird-site"
 *
 * Route: thebird.grudge-studio.com/*
 *
 * Deploy pipeline uploads the output of `node scripts/build-pages.mjs`
 * from the thebird repo into the bucket, preserving paths.
 */
const COI_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
};

const MIME = {
  html: "text/html; charset=utf-8",
  js: "application/javascript; charset=utf-8",
  mjs: "application/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  wasm: "application/wasm",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  ico: "image/x-icon",
  map: "application/json; charset=utf-8",
};

function contentType(key) {
  const ext = key.split(".").pop()?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let key = url.pathname.replace(/^\//, "");
    if (!key || key.endsWith("/")) key += "index.html";

    // Cheap health probes for /services page.
    if (url.pathname === "/__thebird/registry") {
      return new Response(JSON.stringify({ ok: true, host: "r2+worker", ts: Date.now() }), {
        headers: { "content-type": "application/json", ...COI_HEADERS },
      });
    }

    const obj = await env.BIRD.get(key);
    if (!obj) {
      // SPA fallback — let thebird's edge router handle the path.
      const fallback = await env.BIRD.get("index.html");
      if (!fallback) return new Response("not found", { status: 404, headers: COI_HEADERS });
      return new Response(fallback.body, {
        headers: { "content-type": MIME.html, "cache-control": "no-cache", ...COI_HEADERS },
      });
    }

    const headers = new Headers({
      "content-type": contentType(key),
      "cache-control": key.includes(".") && !key.endsWith(".html")
        ? "public, max-age=31536000, immutable"
        : "no-cache",
      ...COI_HEADERS,
    });
    const etag = obj.httpEtag;
    if (etag) headers.set("etag", etag);
    return new Response(obj.body, { headers });
  },
};
