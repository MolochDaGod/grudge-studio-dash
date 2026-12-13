/**
 * legion-fleet MCP — fleet registry + router for Legion pods.
 *
 * Pods POST registerPod on boot. fx (or the dash) then calls:
 *   listPods                    → all live pods with role/host/port
 *   routeToPod(id, name, args)  → forwards a tools/call to that pod's MCP
 *   spawnContinuation(role)     → picks a free pod, returns its continuation
 *
 * Copy this folder into a thebird checkout at:
 *   .thebird/webservers/legion-fleet/
 */
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 0);
const POD_TTL_MS = 5 * 60_000;

/** @type {Map<string, {id:string, role:string, host:string, mcp_port:number, last:number}>} */
const POD_REGISTRY = new Map();

function livePods() {
  const now = Date.now();
  for (const [id, p] of POD_REGISTRY) {
    if (now - p.last > POD_TTL_MS) POD_REGISTRY.delete(id);
  }
  return [...POD_REGISTRY.values()];
}

async function callPod(pod, name, args) {
  const r = await fetch(`http://${pod.host}:${pod.mcp_port}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return await r.json();
}

const TOOLS = {
  registerPod: {
    description: "Pod-side heartbeat. Pods call this on boot and every minute.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" }, role: { type: "string" },
        host: { type: "string" }, mcp_port: { type: "number" },
      },
      required: ["id", "host", "mcp_port"],
      additionalProperties: false,
    },
    async run({ id, role = "generalist", host, mcp_port }) {
      POD_REGISTRY.set(id, { id, role, host, mcp_port, last: Date.now() });
      return { ok: true, registered: id, fleet_size: livePods().length };
    },
  },
  listPods: {
    description: "All currently live Legion pods.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() { return { pods: livePods() }; },
  },
  routeToPod: {
    description: "Forward a tools/call to one specific pod's MCP.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        arguments: { type: "object" },
      },
      required: ["id", "name"],
      additionalProperties: false,
    },
    async run({ id, name, arguments: args }) {
      const pod = POD_REGISTRY.get(id);
      if (!pod) throw new Error(`unknown pod ${id}`);
      return await callPod(pod, name, args ?? {});
    },
  },
  spawnContinuation: {
    description: "Pick a free pod matching role; return its continuation note.",
    inputSchema: {
      type: "object",
      properties: { role: { type: "string" } },
      additionalProperties: false,
    },
    async run({ role = "generalist" } = {}) {
      const candidates = livePods().filter((p) => p.role === role);
      if (!candidates.length) throw new Error(`no live pods with role=${role}`);
      // Simplest fair pick: least-recently-registered.
      candidates.sort((a, b) => a.last - b.last);
      const chosen = candidates[0];
      const cont = await callPod(chosen, "getContinuation", {});
      return { pod: chosen, continuation: cont };
    },
  },
};

function rpc(id, result, error) {
  return error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result };
}

async function handle(body) {
  const { id, method, params } = body ?? {};
  if (method === "initialize") {
    return rpc(id, { protocolVersion: "2024-11-05",
      serverInfo: { name: "legion-fleet", version: "0.1.0" },
      capabilities: { tools: {} } });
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
    const pods = livePods();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Legion Fleet</title>
<h1>Legion fleet</h1>
<p>${pods.length} live pod(s):</p>
<ul>${pods.map((p) => `<li><code>${p.id}</code> — ${p.role} @ ${p.host}:${p.mcp_port}</li>`).join("")}</ul>`);
    return;
  }
  if (req.method === "POST" && (req.url === "/mcp" || req.url === "/__thebird/mcp/legion-fleet")) {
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
  console.log(`legion-fleet MCP listening on 127.0.0.1:${port}`);
});
