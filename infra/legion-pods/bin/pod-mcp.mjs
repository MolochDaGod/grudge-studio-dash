/**
 * pod-mcp — per-pod JSON-RPC MCP server.
 *
 * Exposes just enough to let fx or the Grudge dash drive the pod from the
 * outside: list the workspace, run a shell command, read/write a file,
 * and report a short "continuation" (what the agent was last doing, so a
 * fresh agent can pick up without re-deriving context).
 *
 * This is deliberately tiny. Heavy capabilities (model calls, web
 * fetches) live in the browser-side fx, not here.
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile, writeFile, readdir, stat, mkdir } from "node:fs/promises";
import path from "node:path";

const PORT = Number(process.env.POD_MCP_PORT ?? 7777);
const WORKDIR = process.env.POD_WORKDIR ?? "/home/workspace";
const LEGION_ID = process.env.LEGION_ID ?? "pod-unknown";
const SHELL = process.env.POD_SHELL ?? "bash";
const STATE_FILE = path.join(WORKDIR, ".legion", "continuation.json");

async function loadContinuation() {
  try { return JSON.parse(await readFile(STATE_FILE, "utf8")); }
  catch { return { legion: LEGION_ID, note: "", task: null, updated: 0 }; }
}
async function saveContinuation(patch) {
  const cur = await loadContinuation();
  const next = { ...cur, ...patch, legion: LEGION_ID, updated: Date.now() };
  await mkdir(path.dirname(STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, JSON.stringify(next, null, 2));
  return next;
}

function resolveSafe(p) {
  const full = path.resolve(WORKDIR, p ?? ".");
  if (!full.startsWith(WORKDIR)) throw new Error("path escapes workspace");
  return full;
}

const TOOLS = {
  podInfo: {
    description: "Identity + where the pod is rooted.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() {
      return { legion: LEGION_ID, workdir: WORKDIR, role: process.env.LEGION_ROLE };
    },
  },
  listFiles: {
    description: "List files under the workspace (shallow).",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      additionalProperties: false,
    },
    async run({ path: p } = {}) {
      const full = resolveSafe(p);
      const names = await readdir(full);
      const out = await Promise.all(names.map(async (n) => {
        const s = await stat(path.join(full, n));
        return { name: n, dir: s.isDirectory(), size: s.size, mtime: s.mtimeMs };
      }));
      return { path: p ?? ".", entries: out };
    },
  },
  readFile: {
    description: "Read a UTF-8 file from the workspace.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
    async run({ path: p }) {
      const full = resolveSafe(p);
      return { path: p, content: await readFile(full, "utf8") };
    },
  },
  writeFile: {
    description: "Overwrite a UTF-8 file in the workspace.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
      additionalProperties: false,
    },
    async run({ path: p, content }) {
      const full = resolveSafe(p);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, content);
      return { path: p, bytes: Buffer.byteLength(content) };
    },
  },
  runShell: {
    description: "Run a shell command in the workspace. 120s hard limit. Returns stdout+stderr+code.",
    inputSchema: {
      type: "object",
      properties: { cmd: { type: "string" }, timeoutMs: { type: "number" } },
      required: ["cmd"],
      additionalProperties: false,
    },
    async run({ cmd, timeoutMs = 120_000 }) {
      return await new Promise((resolve) => {
        const child = spawn(SHELL, ["-lc", cmd], { cwd: WORKDIR });
        let out = "", err = "";
        child.stdout.on("data", (d) => { out += d; });
        child.stderr.on("data", (d) => { err += d; });
        const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code, stdout: out.slice(-20_000), stderr: err.slice(-20_000) });
        });
      });
    },
  },
  getContinuation: {
    description: "Read the last continuation note so a fresh agent can resume.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() { return await loadContinuation(); },
  },
  setContinuation: {
    description: "Persist 'what I was doing / what to do next' for the next agent.",
    inputSchema: {
      type: "object",
      properties: {
        note: { type: "string" },
        task: { type: "object" },
      },
      additionalProperties: false,
    },
    async run({ note, task }) { return await saveContinuation({ note, task }); },
  },
};

function rpc(id, result, error) {
  return error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result };
}

async function handle(body) {
  const { id, method, params } = body ?? {};
  if (method === "initialize") {
    return rpc(id, { protocolVersion: "2024-11-05",
      serverInfo: { name: `legion-pod-${LEGION_ID}`, version: "0.1.0" },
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
      const r = await tool.run(args);
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(r) }] });
    } catch (e) {
      return rpc(id, null, { code: -32000, message: String(e?.message ?? e) });
    }
  }
  return rpc(id, null, { code: -32601, message: `unknown method ${method}` });
}

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, legion: LEGION_ID, ts: Date.now() }));
    return;
  }
  if (req.method === "POST" && req.url === "/mcp") {
    let buf = ""; for await (const c of req) buf += c;
    let body; try { body = JSON.parse(buf); }
    catch { res.writeHead(400); res.end("bad json"); return; }
    const out = await handle(body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
    return;
  }
  res.writeHead(404); res.end();
}).listen(PORT, "0.0.0.0", () => {
  // eslint-disable-next-line no-console
  console.log(`[pod-mcp] ${LEGION_ID} listening on :${PORT}`);
});
