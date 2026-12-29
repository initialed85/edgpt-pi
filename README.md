# edgpt-pi

Pi extension loaded into per-user edgpt Pi agents (slopyphus). Registers `owui_post`, which posts an
asynchronous message into the user's Open WebUI "Pi" chat via `edgpt-pi-bridge`.

Env:
- `EDGPT_BRIDGE_URL` (default `http://edgpt-pi-bridge.edgpt.svc.cluster.local:8080`)
- `EDGPT_BRIDGE_TOKEN` (per-user token; unset disables the tool)
