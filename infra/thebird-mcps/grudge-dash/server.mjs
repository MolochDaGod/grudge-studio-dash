/**
 * grudge-dash MCP — thebird webserver wrapping the same health/SSOT
 * calls the dashboard's Services.tsx uses, exposed as JSON-RPC 2.0
 * tools over /mcp so fx (and any MCP client) can drive them.
 *
 * Copy this folder into a thebird checkout at:
 *   .thebird/webservers/grudge-dash/
 * then:
 *   cd .thebird/webservers/grudge-dash && npm install && npm start
 *
 * Live at http://127.0.0.1:4173/sites/grudge-dash/ ; MCP at
 * http://127.0.0.1:4173/__thebird/mcp/grudge-dash .
 */
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 0);
const API = {
  auth: "https://id.grudge-studio.com",
  game: "https://grudge-api-production-0d46.up.railway.app",
  survival: "https://survival-api-production.up.railway.app",
  engine: "https://the-engine.up.railway.app",
  open: "https://open.grudge-studio.com",
  objectstore: "https://objectstore.grudge-studio.com",
  assetsCdn: "https://assets.grudge-studio.com",
  ai: "https://ai.grudge-studio.com",
  forge: "https://forge.grudge-studio.com",
  launcher: "https://launcher.grudge-studio.com",
  gameServers: "https://grudge-game-servers.grudge.workers.dev",
};

const SERVICES = [
  { key: "auth", url: API.auth, path: "/login", layer: "identity" },
  { key: "api", url: API.game, path: "/api/health", layer: "game-api" },
  { key: "survival", url: API.survival, path: "/api/healthz", layer: "game-api" },
  { key: "engine", url: API.engine, path: "/api/health", layer: "game-api" },
  { key: "open-api", url: API.open, path: "/api/health", layer: "game-api" },
  { key: "colyseus", url: API.game, path: "/api/health", layer: "realtime" },
  { key: "game-servers", url: API.gameServers, path: "/health", layer: "realtime" },
  { key: "assets-api", url: API.objectstore, path: "/health", layer: "assets" },
  { key: "assets-cdn", url: API.assetsCdn, path: "/js/grudge-fleet.js", layer: "assets" },
  { key: "ai", url: API.ai, path: "/health", layer: "tools" },
  { key: "forge", url: API.forge, path: "/", layer: "tools" },
  { key: "launcher", url: API.launcher, path: "/", layer: "edge" },
];

const TOOLS = {
  listServices: {
    description: "List every backend service the Grudge Studio dash probes, with origin and health path.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() {
      return { services: SERVICES };
    },
  },
  probeHealth: {
    description: "GET the healthPath for one service (or all if key omitted). Returns status + latency.",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string" } },
      additionalProperties: false,
    },
    async run({ key } = {}) {
      const targets = key ? SERVICES.filter((s) => s.key === key) : SERVICES;
      const results = await Promise.all(
        targets.map(async (s) => {
          const t0 = Date.now();
          try {
            const r = await fetch(s.url + s.path, { method: "GET" });
            return { key: s.key, ok: r.ok, status: r.status, ms: Date.now() - t0 };
          } catch (e) {
            return { key: s.key, ok: false, error: String(e), ms: Date.now() - t0 };
          }
        }),
      );
      return { results };
    },
  },
  readSSOT: {
    description: "Fetch a JSON object from the Game API SSOT by path (e.g. /api/characters/me).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Path on grudge-api, must start with /api/" },
        token: { type: "string", description: "Grudge ID JWT; optional for public paths" },
      },
      required: ["path"],
      additionalProperties: false,
    },
    async run({ path, token } = {}) {
      if (!path?.startsWith("/api/")) throw new Error("path must start with /api/");
      const r = await fetch(API.game + path, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      const body = await r.text();
      try {
        return { status: r.status, json: JSON.parse(body) };
      } catch {
        return { status: r.status, text: body };
      }
    },
  },
};

function rpc(id, result, error) {
  return error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result };
}

async function handleMcp(body) {
  const { id, method, params } = body ?? {};
  if (method === "initialize") {
    return rpc(id, { protocolVersion: "2024-11-05", serverInfo: { name: "grudge-dash", version: "0.1.0" }, capabilities: { tools: {} } });
  }
  if (method === "tools/list") {
    return rpc(id, {
      tools: Object.entries(TOOLS).map(([name, t]) => ({
        name,
        description: t.description,
        inputSchema: t.inputSchema,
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
      return rpc(id, null, { code: -32000, message: String(e) });
    }
  }
  return rpc(id, null, { code: -32601, message: `unknown method ${method}` });
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Grudge Dash MCP</title>
<h1>grudge-dash</h1>
<p>MCP endpoint: <code>/__thebird/mcp/grudge-dash</code></p>
<p>Tools: ${Object.keys(TOOLS).join(", ")}</p>`);
    return;
  }
  if (req.method === "POST" && (req.url === "/mcp" || req.url === "/__thebird/mcp/grudge-dash")) {
    let chunks = "";
    for await (const c of req) chunks += c;
    let body;
    try { body = JSON.parse(chunks); } catch { res.writeHead(400); res.end("bad json"); return; }
    const out = await handleMcp(body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
    return;
  }
  res.writeHead(404); res.end();
});

server.listen(PORT, "127.0.0.1", () => {
  const { port } = server.address();
  // eslint-disable-next-line no-console
  console.log(`grudge-dash MCP listening on 127.0.0.1:${port}`);
});
