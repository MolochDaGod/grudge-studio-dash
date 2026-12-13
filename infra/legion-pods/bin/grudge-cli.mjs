#!/usr/bin/env node
/**
 * grudge — tiny CLI inside each pod.
 *
 * Usage:
 *   grudge status                 pod identity + last continuation
 *   grudge claim <task-id>        mark a task as owned by this pod
 *   grudge handoff "<note>"       save a continuation note for the next agent
 *   grudge continue               print what the previous agent left behind
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const WORKDIR = process.env.POD_WORKDIR ?? "/home/workspace";
const LEGION_ID = process.env.LEGION_ID ?? "pod-unknown";
const STATE = path.join(WORKDIR, ".legion", "continuation.json");

async function read() {
  try { return JSON.parse(await readFile(STATE, "utf8")); }
  catch { return { legion: LEGION_ID, note: "", task: null, updated: 0 }; }
}
async function write(patch) {
  const cur = await read();
  const next = { ...cur, ...patch, legion: LEGION_ID, updated: Date.now() };
  await mkdir(path.dirname(STATE), { recursive: true });
  await writeFile(STATE, JSON.stringify(next, null, 2));
  return next;
}

const [, , cmd, ...rest] = process.argv;
switch (cmd) {
  case "status": {
    const s = await read();
    console.log(JSON.stringify({ pod: LEGION_ID, continuation: s }, null, 2));
    break;
  }
  case "claim": {
    const task = rest[0];
    if (!task) { console.error("usage: grudge claim <task-id>"); process.exit(1); }
    console.log(JSON.stringify(await write({ task: { id: task, claimedAt: Date.now() } }), null, 2));
    break;
  }
  case "handoff": {
    const note = rest.join(" ");
    if (!note) { console.error('usage: grudge handoff "<note>"'); process.exit(1); }
    console.log(JSON.stringify(await write({ note }), null, 2));
    break;
  }
  case "continue": {
    const s = await read();
    if (!s.note && !s.task) { console.log("(no continuation on record)"); break; }
    console.log(`# last pod: ${s.legion}`);
    if (s.task) console.log(`# claimed task: ${JSON.stringify(s.task)}`);
    if (s.note) console.log(`\n${s.note}`);
    break;
  }
  default:
    console.log("grudge <status|claim <id>|handoff \"<note>\"|continue>");
    process.exit(cmd ? 1 : 0);
}
