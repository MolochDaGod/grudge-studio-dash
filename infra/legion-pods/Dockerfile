# Legion Pod — a disposable, agent-drivable dev box for Grudge Studio.
#
# One pod = one Legion agent's workbench. It bundles:
#   - openvscode-server         (browser VS Code the user and agent share)
#   - a shell entrypoint        (bash + git + node 22 + python3 + pnpm)
#   - a thebird-compatible MCP  (bin/pod-mcp.mjs; mounted into the fleet host)
#   - the grudge-cli helpers    (status, claim, handoff, continue)
#
# Scale out by running multiple containers; each one claims a different
# `LEGION_ID` and reports to the fleet registry at POD_FLEET_URL.

FROM gitpod/openvscode-server:latest

USER root

# Toolchain the agents need to actually finish work.
RUN apt-get update && apt-get install -y --no-install-recommends \
      git curl ca-certificates jq ripgrep fd-find python3 python3-pip tini \
    && rm -rf /var/lib/apt/lists/*

# Node 22 (openvscode ships 20, we want parity with thebird's `node >= 22`).
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y nodejs \
    && npm i -g pnpm wrangler

# Pod runtime: agent loop, MCP server, grudge-cli.
COPY --chown=openvscode-server:openvscode-server bin /pod/bin
COPY --chown=openvscode-server:openvscode-server extensions /pod/extensions

# Preinstall the Claude Code extension and the Grudge Legion extension
# so an agent can start working the moment the pod boots.
RUN su openvscode-server -c "code-server --install-extension /pod/extensions/legion.vsix || true" \
 && su openvscode-server -c "code-server --install-extension anthropic.claude-code || true"

ENV POD_WORKDIR=/home/workspace \
    POD_MCP_PORT=7777 \
    POD_SHELL=bash \
    LEGION_ROLE=generalist
EXPOSE 3000 7777

USER openvscode-server
WORKDIR /home/workspace

ENTRYPOINT ["/usr/bin/tini","--","/pod/bin/boot.sh"]
