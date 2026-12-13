/**
 * grudge-assets MCP — thebird webserver for the asset pipeline.
 *
 * Tools:
 *   catalogList       list entries in the ObjectStore catalog (optionally filtered by prefix)
 *   probeAsset        HEAD a CDN URL to check size, status, cache state
 *   sanitizePatch     ask ObjectStore to re-run the Three.js sanitize patch on a GLB
 *   scoreQuality      QA score (bones, textures, tris, materials) — stub that calls
 *                     the asset-qa tool if present in the pod, else returns a
 *                     structured "not available" result
 *
 * Copy this folder into a thebird checkout at:
 *   .thebird/webservers/grudge-assets/
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";

const PORT = Number(process.env.PORT ?? 0);
const OBJECTSTORE = process.env.GRUDGE_OBJECTSTORE ?? "https://objectstore.grudge-studio.com";
const CDN = process.env.GRUDGE_ASSETS_CDN ?? "https://assets.grudge-studio.com";
const QA_BIN = process.env.GRUDGE_QA_BIN ?? ""; // optional — path to asset-qa binary inside the pod

async function fetchJson(url, init) {
  const r = await fetch(url, init);
  const text = await r.text();
  try { return { status: r.status, json: JSON.parse(text) }; }
  catch { return { status: r.status, text }; }
}

const TOOLS = {
  catalogList: {
    description: "List entries in the ObjectStore catalog. Optional prefix narrows (e.g. 'warlords/').",
    inputSchema: {
      type: "object",
      properties: { prefix: { type: "string" }, limit: { type: "number" } },
      additionalProperties: false,
    },
    async run({ prefix = "", limit = 100 } = {}) {
      const u = new URL(OBJECTSTORE + "/catalog");
      if (prefix) u.searchParams.set("prefix", prefix);
      u.searchParams.set("limit", String(limit));
      return await fetchJson(u.toString());
    },
  },

  probeAsset: {
    description: "HEAD the CDN for one asset path. Returns size, status, cache-control, etag, age.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
    async run({ path }) {
      const url = path.startsWith("http") ? path : CDN + (path.startsWith("/") ? path : "/" + path);
      const t0 = Date.now();
      const r = await fetch(url, { method: "HEAD" });
      const headers = {};
      for (const [k, v] of r.headers.entries()) headers[k] = v;
      return {
        url,
        status: r.status,
        ok: r.ok,
        size: Number(r.headers.get("content-length") ?? 0),
        ms: Date.now() - t0,
        headers: {
          "content-type": headers["content-type"],
          "content-length": headers["content-length"],
          "cache-control": headers["cache-control"],
          "etag": headers["etag"],
          "age": headers["age"],
          "cf-cache-status": headers["cf-cache-status"],
        },
      };
    },
  },

  sanitizePatch: {
    description: "Ask ObjectStore to re-run the Three.js sanitize patch on a stored GLB by key.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "ObjectStore key, e.g. 'warlords/characters/foo.glb'" },
        token: { type: "string", description: "Grudge ID JWT with asset-write scope" },
      },
      required: ["key", "token"],
      additionalProperties: false,
    },
    async run({ key, token }) {
      const r = await fetch(OBJECTSTORE + "/assets/sanitize", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ key }),
      });
      const text = await r.text();
      try { return { status: r.status, json: JSON.parse(text) }; }
      catch { return { status: r.status, text }; }
    },
  },

  scoreQuality: {
    description: "Run the GLB QA scorer against a URL. Returns bones, textures, tris, materials, warnings. Requires GRUDGE_QA_BIN env var to point at the asset-qa binary in the pod; otherwise returns a structured 'unavailable' result.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
      additionalProperties: false,
    },
    async run({ url }) {
      if (!QA_BIN) {
        return {
          available: false,
          reason: "GRUDGE_QA_BIN not set in this pod",
          hint: "export GRUDGE_QA_BIN=/path/to/asset-qa; restart this MCP.",
        };
      }
      return await new Promise((resolve) => {
        const child = spawn(QA_BIN, ["--url", url, "--json"]);
        let out = "", err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code !== 0) { resolve({ available: true, ok: false, code, stderr: err.slice(-4000) }); return; }
          try { resolve({ available: true, ok: true, score: JSON.parse(out) }); }
          catch { resolve({ available: true, ok: true, raw: out.slice(0, 20_000) }); }
        });
      });
    },
  },
};

function rpc(id, result, error) {
  return error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result };
}

async function handle(body) {
  const { id, method, params } = body ?? {};
  if (method === "initialize") {
    return rpc(id, {
      protocolVersion: "2024-11-05",
      serverInfo: { name: "grudge-assets", version: "0.1.0" },
      capabilities: { tools: {} },
    });
  }
  if (method === "tools/list") {
    return rpc(id, {
      tools: Object.entries(TOOLS).map(([name, t]) => ({
        name, description: t.description, inputSchema: t.inputSchema,
      })),
    });
  }
  if (method === "tools/call") {
    const { name, arguments: args } = params ?? {};
    const tool = TOOLS[name];
    if (!tool) return rpc(id, null, { code: -32601, message: `unknown tool ${name}` });
    try {
      const out = await tool.run(args);
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(out) }] });
    } catch (e) {
      return rpc(id, null, { code: -32000, message: String(e?.message ?? e) });
    }
  }
  return rpc(id, null, { code: -32601, message: `unknown method ${method}` });
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Grudge Assets MCP</title>
<h1>grudge-assets</h1>
<p>MCP: <code>/__thebird/mcp/grudge-assets</code></p>
<p>Tools: ${Object.keys(TOOLS).join(", ")}</p>
<p>ObjectStore: <code>${OBJECTSTORE}</code> — CDN: <code>${CDN}</code> — QA: <code>${QA_BIN || "(none)"}</code></p>`);
    return;
  }
  if (req.method === "POST" && (req.url === "/mcp" || req.url === "/__thebird/mcp/grudge-assets")) {
    let buf = ""; for await (const c of req) buf += c;
    let body; try { body = JSON.parse(buf); }
    catch { res.writeHead(400); res.end("bad json"); return; }
    const out = await handle(body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
    return;
  }
  res.writeHead(404); res.end();
});

server.listen(PORT, "127.0.0.1", () => {
  const { port } = server.address();
  // eslint-disable-next-line no-console
  console.log(`grudge-assets MCP listening on 127.0.0.1:${port}`);
});
