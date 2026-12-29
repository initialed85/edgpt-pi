import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const BASE_URL = (process.env.EDGPT_BRIDGE_URL || "http://edgpt-pi-bridge.edgpt.svc.cluster.local:8080").replace(/\/+$/, "");
const TOKEN = process.env.EDGPT_BRIDGE_TOKEN || "";

export default function activate(pi: ExtensionAPI) {
  if (!TOKEN) return;

  pi.registerTool({
    name: "owui_post",
    label: "Open WebUI post",
    description:
      "Send an asynchronous message to this user's Open WebUI 'Pi' chat. Use this to contact the user later, report completion of a long-running task, or raise something unprompted. Do not use it to answer the turn the user just sent - that answer is relayed automatically.",
    promptSnippet: "Send an async message to the user's Open WebUI Pi chat",
    promptGuidelines: [
      "Replies to a user message from Open WebUI are relayed back automatically; use owui_post only when you are speaking first or following up after the turn ended.",
      "Keep an owui_post message self-contained, concise and readable cold in a chat; no preambles.",
      "Do not narrate progress you will finish in the same turn - post only when the user would otherwise be left waiting.",
    ],
    parameters: Type.Object({
      text: Type.String({ description: "Message text to append to the user's Pi chat in Open WebUI." }),
    }),

    async execute(_toolCallId, params, signal, _onUpdate, _ctx) {
      const text = String(params.text || "").trim();
      if (!text) {
        return { content: [{ type: "text", text: "owui_post needs non-empty text" }], details: { ok: false } };
      }
      try {
        const res = await fetch(`${BASE_URL}/v1/notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
          body: JSON.stringify({ text }),
          signal,
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            content: [{ type: "text", text: `owui_post failed (${res.status}): ${body.error || body.detail || "unknown error"}` }],
            details: { ok: false, status: res.status, error: body.error || body.detail },
          };
        }
        return {
          content: [{ type: "text", text: `posted to Open WebUI Pi chat (chat_id=${body.chat_id || "?"}, message_id=${body.message_id || "?"})` }],
          details: { ok: true, ...body },
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `owui_post failed: ${error instanceof Error ? error.message : String(error)}` }],
          details: { ok: false, error: String(error) },
        };
      }
    },
  });
}
