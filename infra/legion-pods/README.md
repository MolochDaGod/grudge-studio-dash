# Legion Pods — agent continuation runtime

A disposable, agent-drivable dev box: browser VS Code + shell + per-pod MCP,
wired to a fleet registry so grudge-studio Legion agents can claim one,
work in it, and hand continuation to the next agent without losing context.

## Shape

```
+---------------------+        +------------------------------+
|  grudge-studio-dash |  iframe|  thebird (thebird.grudge-… ) |
|  (Services, palette)|<------>|  /__thebird/mcp/legion-fleet |
+----------┬----------+        +---------------┬--------------+
           │ fx                               │ routeToPod / spawnContinuation
           ▼                                  ▼
  +-----------------+    heartbeat    +-----------------+
  |  legion-fleet   |<----------------|   legion-pod-N  |
  |  (registry)     |                 |  openvscode + MCP |
  +-----------------+                 +-----------------+
                                              ▲
                                              │ ssh / web
                                              │
                                        human or agent
```

## Local fleet

```bash
cd infra/legion-pods
docker compose up --build --scale legion=3
```

Each pod:
- registers itself with `legion-fleet` at `host.docker.internal:4173/__thebird/mcp/legion-fleet`,
- exposes browser VS Code on an auto-assigned port (`docker compose port legion-1 3000`),
- exposes its own MCP on another auto-assigned port (`:7777` inside the container).

## `legion-fleet` MCP (thebird webserver)

Copy `infra/thebird-mcps/legion-fleet/` into a thebird checkout at
`.thebird/webservers/legion-fleet/` and `npm start`. Tools:

- `registerPod` — called by pods on boot.
- `listPods` — list live pods.
- `routeToPod(id, name, args)` — forward a tools/call to one pod's MCP.
- `spawnContinuation(role)` — pick a free pod, return its continuation note so a fresh Legion agent can resume.

## Per-pod MCP (`pod-mcp.mjs`)

Tiny on purpose:
- `podInfo`, `listFiles`, `readFile`, `writeFile`, `runShell`
- `getContinuation` / `setContinuation` — the continuation file lives at `/home/workspace/.legion/continuation.json`

## grudge CLI inside the pod

```bash
grudge status               # who am I, what's my continuation
grudge claim task-123       # mark this task owned by this pod
grudge handoff "finished A, next: B in src/x.ts"
grudge continue             # print the last note (what to do next)
```

Works whether the operator is a human SSH'd in, the VS Code agent running
inside the pod, or fx in the dash routing through `legion-fleet`.

## Why this shape

- **Pods are stateless from outside.** State is just `.legion/continuation.json` on the pod volume. Burn and re-roll a pod without losing work.
- **One MCP per concern.** `legion-fleet` knows where pods are; `pod-mcp` does the actual work on one pod. Dash and fx don't care which node runs the pod.
- **Humans and agents share the same seat.** openvscode-server is the UI; the agent is just another process in the same workspace.

## Next steps

- Production fleet: run the compose stack on a Railway or Fly box, put Cloudflare Access in front of each pod's 3000 port, and point the dash's "Open pod" button at it.
- Add `grudge-assets` and `grudge-world` MCPs to the thebird fleet (same template as `grudge-dash`) so a pod can inspect assets and anims from its own agent loop.
- Wire `legion-fleet` into the dash Services page: a new row shows live pod count, with "Open" dropping to the newest pod's VS Code URL.
