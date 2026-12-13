/**
 * grudge-world MCP — thebird webserver for the character + anim pipeline.
 *
 * Tools:
 *   listCharacters    list characters from the registry
 *   listAnimPacks     list baked anim packs
 *   readAnimRegistry  read an animation registry file (JSON) by name
 *   bakeMixamo        trigger a Mixamo→Bip001 bake (stub — shells out if bin available)
 *   publishAnimPack   push an anim pack to the fleet (stub — shells out if bin available)
 *
 * Stubs are structured so an agent can still reason about what's possible even
 * when the backing CLI isn't installed in this pod. Replace with real shells
 * as bins are added to legion-pod images.
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";

const PORT = Number(process.env.PORT ?? 0);
const WORLD_API = process.env.GRUDGE_WORLD_API ?? "https://character.grudge-studio.com";
const BAKE_BIN = process.env.GRUDGE_BAKE_BIN ?? "";
const PUBLISH_BIN = process.env.GRUDGE_PUBLISH_BIN ?? "";

async function fetchJson(url, init) {
  const r = await fetch(url, init);
  const t = await r.text();
  try { return { status: r.status, json: JSON.parse(t) }; }
  catch { return { status: r.status, text: t }; }
}

function runBin(bin, args, timeoutMs = 300_000) {
  return new Promise((resolve) => {
    const child = spawn(bin, args);
    let out = "", err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: out.slice(-20_000), stderr: err.slice(-20_000) });
    });
  });
}

const TOOLS = {
  listCharacters: {
    description: "List characters from the character-animator registry.",
    inputSchema: {
      type: "object",
      properties: { kit: { type: "string", description: "optional kit filter" } },
      additionalProperties: false,
    },
    async run({ kit } = {}) {
      const u = new URL(WORLD_API + "/api/characters");
      if (kit) u.searchParams.set("kit", kit);
      return await fetchJson(u.toString());
    },
  },

  listAnimPacks: {
    description: "List baked anim packs (Bip001 skeleton).",
    inputSchema: {
      type: "object",
      properties: { character: { type: "string" } },
      additionalProperties: false,
    },
    async run({ character } = {}) {
      const u = new URL(WORLD_API + "/api/anim-packs");
      if (character) u.searchParams.set("character", character);
      return await fetchJson(u.toString());
    },
  },

  readAnimRegistry: {
    description: "Read one animation registry JSON by name (e.g. 'crafting', 'combat').",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
      additionalProperties: false,
    },
    async run({ name }) {
      return await fetchJson(`${WORLD_API}/api/anim-registry/${encodeURIComponent(name)}`);
    },
  },

  bakeMixamo: {
    description: "Retarget a Mixamo FBX to Bip001 and bake. Requires GRUDGE_BAKE_BIN in this pod; otherwise returns an unavailable result.",
    inputSchema: {
      type: "object",
      properties: {
        fbx: { type: "string", description: "URL or local path to the Mixamo FBX" },
        character: { type: "string", description: "target character slug" },
        name: { type: "string", description: "output clip name" },
      },
      required: ["fbx", "character", "name"],
      additionalProperties: false,
    },
    async run({ fbx, character, name }) {
      if (!BAKE_BIN) {
        return { available: false, reason: "GRUDGE_BAKE_BIN not set",
                 hint: "install the bake binary in the legion-pod image, then set GRUDGE_BAKE_BIN." };
      }
      return { available: true, ...(await runBin(BAKE_BIN, ["--fbx", fbx, "--character", character, "--name", name])) };
    },
  },

  publishAnimPack: {
    description: "Publish an anim pack directory to the fleet. Requires GRUDGE_PUBLISH_BIN; otherwise returns unavailable.",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "local path to the baked pack directory" },
        name: { type: "string" },
      },
      required: ["dir", "name"],
      additionalProperties: false,
    },
    async run({ dir, name }) {
      if (!PUBLISH_BIN) {
        return { available: false, reason: "GRUDGE_PUBLISH_BIN not set",
                 hint: "install the publish binary in the pod image." };
      }
      return { available: true, ...(await runBin(PUBLISH_BIN, ["--dir", dir, "--name", name])) };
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
      serverInfo: { name: "grudge-world", version: "0.1.0" },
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
    res.end(`<!doctype html><title>Grudge World MCP</title>
<h1>grudge-world</h1>
<p>MCP: <code>/__thebird/mcp/grudge-world</code></p>
<p>Tools: ${Object.keys(TOOLS).join(", ")}</p>
<p>World API: <code>${WORLD_API}</code> — bake bin: <code>${BAKE_BIN || "(none)"}</code> — publish bin: <code>${PUBLISH_BIN || "(none)"}</code></p>`);
    return;
  }
  if (req.method === "POST" && (req.url === "/mcp" || req.url === "/__thebird/mcp/grudge-world")) {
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
  console.log(`grudge-world MCP listening on 127.0.0.1:${port}`);
});
