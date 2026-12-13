# thebird in Grudge Studio

> One sandbox, one agent loop, three MCPs, generative output as live cards.

## What this is

[thebird](https://github.com/AnEntrypoint/thebird) is an in-browser bash shell
running in a Web Worker over OPFS: bashkit (WASM bash), `git`, `sqlite3`,
`python3`, `pip`, `curl`, `wget`, and fx's WebAssembly LLM core. It ships a
**webserver registry** (`.thebird/webservers/<name>/` → live at
`/sites/<name>/`), **lazy Craft apps** (GridCraft/WordCraft/PDFCraft), and
**MCP endpoints** at `/__thebird/mcp/<id>`. It needs COOP/COEP on the host.

Inside Grudge Studio, it is the **agent runtime** — not just a terminal. The
dash is the chrome around it.

## Architecture (three layers, each with one owner)

### 1. Agentic layer — fx + MCP

fx is already in thebird and already has a capability prompt. Don't add another
agent framework. One agent loop, three MCPs registered as thebird webservers:

| MCP | Endpoint | Owns |
|-----|----------|------|
| `grudge-dash` | `/__thebird/mcp/grudge-dash` | Service health, Railway controls, SSOT reads |
| `grudge-assets` | `/__thebird/mcp/grudge-assets` | ObjectStore + R2 CDN, sanitize patch, QA scoring |
| `grudge-world` | `/__thebird/mcp/grudge-world` | Character/anim registry, Mixamo bake, anim packs |

`grudge-dash` skeleton lives at `infra/thebird-mcps/grudge-dash/` in this repo
— copy into a thebird checkout at `.thebird/webservers/grudge-dash/` and
`npm start`. The other two follow the same template.

**Model routing.** Default `fx ask` to `puter.ai` (user pays their own Puter
quota). Signed-in users override with their own key via
`window.THEBIRD_FX = { apiKey, model }` — set from the dash on the thebird
iframe after auth.

### 2. Generative layer — one pipeline, many surfaces

Same primitives in three surfaces:

- **In chat** — `fx ask "generate 3 island biome variants, write to grudge/islands/"` writes to `puter.fs` under `grudge/`.
- **In Craft apps** — WordCraft (patch notes/lore), PDFCraft (design docs), GridCraft (asset CSVs), and a new **SceneCraft** that renders a Three.js scene from a JSON descriptor and lets fx mutate it. Each is a lazy Node adapter (same shape as `bin/thebird-craft.js`).
- **In the dash** — Assets, AssetBrowser, SchemaEditor get an "⚡ ask fx" button that posts the selection as context to `grudge-assets` through the thebird iframe. No second LLM integration.

Generated results render as **live cards** via `window.THEBIRD_FEATURES` —
GLB previews, asset diffs, health charts — not text in a scrollback.

### 3. Intuitive layer — the shell is the UI

Stop building bespoke admin pages. The dash keeps the surfaces that need
custom UI (Services, AssetBrowser, Overview, games). Everything else becomes a
thebird webserver with the Discord shell scaffold: patch-notes editor,
feature-flag toggler, GBUX ops console, moderation queue. Each one is a
folder, `npm start`, live.

Three keystone affordances in the dash:

- **Global `/` palette** that runs in thebird — fx call, shell command, page nav, or Craft open.
- **"Open in thebird" on every row** — services, assets, characters, islands get a terminal icon that drops you in `fx ask` with that entity as context.
- **Session handoff** — dash and thebird share the Grudge ID JWT (same `.grudge-studio.com` cookie domain). OPFS holds drafts; `puter.fs` holds persistent work.

## Hosting

thebird needs COOP/COEP. The chosen path: **R2 static bucket behind a
Cloudflare Worker that stamps the headers**. Code is in
`infra/thebird-worker/` (`worker.js` + `wrangler.toml`).

```
wrangler deploy
# upload built thebird (output of `node scripts/build-pages.mjs`) to R2:
for f in $(find out -type f); do
  wrangler r2 object put "thebird-site/${f#out/}" --file="$f" --remote
done
```

Route: `thebird.grudge-studio.com/*`. Already added to the dash's `SERVICES`
catalog (`src/lib/config.ts`) and Sidebar Infrastructure section.

## Build order

Shortest path to the feel:

1. **Host it.** Deploy the Worker; upload a built thebird to R2. Confirm
   `/__thebird/registry` returns JSON with COOP/COEP headers.
2. **Wire fx → puter.ai.** From the dash, inject `window.THEBIRD_FX` into
   the thebird iframe after Grudge ID login.
3. **Ship `grudge-dash` MCP first.** It proves the loop: Services.tsx calls
   it, thebird exposes it, fx uses it.
4. **Add `grudge-assets` + `grudge-world` MCPs.** Now the agent can inspect
   and fix the pipeline end-to-end from a tab.
5. **SceneCraft + GridCraft on SSOT CSV.** First "oh, that's actually useful"
   moment.
6. **Palette + "Open in thebird" buttons in the dash.** Dash and shell feel
   like one product.

## What not to do

- No parallel agent framework. fx + MCP is enough.
- No GBUX paywall on puter.ai in v1. Users bring their own Puter quota — that
  *is* the monetization. GBUX kicks in only for server-authoritative state the
  sandbox can't hold (rooms, leaderboards, economy).
- Don't let the shell drift off-brand. Theme with `fantasy-panel` /
  `gold-text` tokens.
- Don't skip COOP/COEP. OPFS, workers, and fx WASM silently degrade without
  them.

## Files added by this integration

- `src/lib/config.ts` — `ServiceKey "thebird"` + `SERVICES[]` entry.
- `src/components/Sidebar.tsx` — Infrastructure → thebird Shell link.
- `infra/thebird-worker/` — COOP/COEP Cloudflare Worker + wrangler config.
- `infra/thebird-mcps/grudge-dash/` — first MCP webserver, drop-in to
  thebird's `.thebird/webservers/`.
- `docs/THEBIRD_INTEGRATION.md` — this doc.
