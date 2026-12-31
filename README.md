# edgpt-pi

Pi extension loaded into per-user edgpt Pi agents (slopyphus). Registers `owui_post`, which posts an
asynchronous message into the user's Open WebUI "Pi" chat via `edgpt-pi-bridge`.

- `text` optional when `paths`/`files` are given
- `paths` (or alias `files`): local file paths read and sent as base64 attachments (10 MiB/file,
  25 MiB/message); images become native OWUI image attachments
- Recent tool executions since the last post are attached as a collapsible Activity block automatically
  (last 20 steps; `owui_post` itself excluded)

Env:
- `EDGPT_BRIDGE_URL` (default `http://edgpt-pi-bridge.edgpt.svc.cluster.local:8080`)
- `EDGPT_BRIDGE_TOKEN` (per-user token; unset disables the tool)
