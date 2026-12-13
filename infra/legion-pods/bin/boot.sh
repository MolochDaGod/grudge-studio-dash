#!/usr/bin/env bash
# Legion pod entrypoint.
#   1. Resolve a stable LEGION_ID (or claim one from the fleet).
#   2. Start the pod MCP (exposes pod shell + file ops to fx / grudge-dash).
#   3. Hand off to openvscode-server so a human or agent can attach.
set -euo pipefail

: "${POD_MCP_PORT:=7777}"
: "${POD_WORKDIR:=/home/workspace}"
: "${LEGION_ROLE:=generalist}"
: "${POD_FLEET_URL:=}"

if [[ "${LEGION_ID:-auto}" == "auto" ]]; then
  LEGION_ID="pod-$(cat /proc/sys/kernel/random/uuid | cut -c1-8)"
fi
export LEGION_ID

echo "[legion] id=${LEGION_ID} role=${LEGION_ROLE} mcp=${POD_MCP_PORT}"

mkdir -p "$POD_WORKDIR"
cd "$POD_WORKDIR"

# Pod MCP in background — stays up for the life of the container.
node /pod/bin/pod-mcp.mjs &
MCP_PID=$!

# Register with the fleet if a registry URL was supplied. Best-effort —
# never block boot on a flaky network.
if [[ -n "$POD_FLEET_URL" ]]; then
  curl -fsS -m 3 -X POST "$POD_FLEET_URL" \
    -H "content-type: application/json" \
    --data "$(jq -n \
      --arg id "$LEGION_ID" --arg role "$LEGION_ROLE" --arg host "$(hostname)" \
      '{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"registerPod",arguments:{id:$id,role:$role,host:$host,mcp_port:'"$POD_MCP_PORT"'}}}')" \
    || echo "[legion] fleet register failed (continuing)"
fi

# Hand off to openvscode-server as PID 1's foreground child.
# --without-connection-token so an agent can reach it via a known URL;
# the gateway in front of the fleet should enforce auth.
trap "kill $MCP_PID || true" EXIT
exec /home/.openvscode-server/bin/openvscode-server \
  --host 0.0.0.0 \
  --port 3000 \
  --without-connection-token \
  --accept-server-license-terms \
  --server-data-dir /home/openvscode-server/.ovsc \
  --default-folder "$POD_WORKDIR"
