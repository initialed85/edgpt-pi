import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const BASE_URL = (process.env.EDGPT_BRIDGE_URL || "http://edgpt-pi-bridge.edgpt.svc.cluster.local:8080").replace(/\/+$/, "");
const TOKEN = process.env.EDGPT_BRIDGE_TOKEN || "";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_ACTIVITY_STEPS = 20;
const SUMMARY_CHARS = 200;

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
};

type ActivityStep = { name: string; summary?: string; ok: boolean; duration_ms: number };
const activity: ActivityStep[] = [];
const openTools = new Map<string, { name: string; startedAt: number; argsSummary: string }>();

function safeJson(value: unknown): string {
  try {
    return typeof value === "string" ? value : JSON.stringify(value) || "";
  } catch {
    return String(value);
  }
}

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    })
    .replace(/&#([0-9]+);/g, (_m, dec) => {
      const n = parseInt(dec, 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : "";
    });
}

function cleanLine(value: unknown, maxLen = 80): string {
  const raw = typeof value === "string" ? value : safeJson(value);
  const lines = raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return "";
  let line = decodeEntities(lines[0])
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/`/g, "'")
    .replace(/</g, "‹")
    .replace(/>/g, "›")
    .replace(/\s+/g, " ")
    .trim();
  if (/^(none|null|undefined)$/i.test(line)) return "";
  if (maxLen > 0 && line.length > maxLen) line = `${line.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  return line;
}

function summarise(value: unknown): string {
  let text = "";
  if (typeof value === "string") {
    text = value;
  } else if (value && typeof value === "object" && Array.isArray((value as any).content)) {
    text = (value as any).content
      .filter((part: any) => part?.type === "text" && typeof part.text === "string")
      .map((part: any) => part.text)
      .join(" ");
    if (!text && typeof (value as any).isError === "boolean") {
      text = safeJson((value as any).details ?? {}).slice(0, 120);
    }
  } else {
    text = safeJson(value);
  }
  return cleanLine(text, 60);
}

export default function activate(pi: ExtensionAPI) {
  if (!TOKEN) return;

  pi.on("tool_execution_start", async (event: any) => {
    if (!event?.toolName || event.toolName === "owui_post") return;
    openTools.set(String(event.toolCallId || ""), {
      name: String(event.toolName),
      startedAt: Date.now(),
      argsSummary: summarise(event.args),
    });
  });

  pi.on("tool_execution_end", async (event: any) => {
    if (!event?.toolName || event.toolName === "owui_post") return;
    const id = String(event.toolCallId || "");
    const open = openTools.get(id);
    openTools.delete(id);
    const summary = summarise(event.result) || open?.argsSummary || "";
    activity.push({
      name: String(event.toolName || open?.name || "tool"),
      summary,
      ok: !event.isError,
      duration_ms: open ? Math.max(0, Date.now() - open.startedAt) : 0,
    });
    while (activity.length > MAX_ACTIVITY_STEPS) activity.shift();
  });

  pi.registerTool({
    name: "owui_post",
    label: "Open WebUI post",
    description:
      "Send an asynchronous message to this user's Open WebUI 'Pi' chat, optionally attaching local files (e.g. images) as native attachments. Use this to contact the user later, report completion of a long-running task, or raise something unprompted. Do not use it to answer the turn the user just sent - that answer is relayed automatically.",
    promptSnippet: "Send an async message (and optional local files) to the user's Open WebUI Pi chat",
    promptGuidelines: [
      "Replies to a user message from Open WebUI are relayed back automatically; use owui_post only when you are speaking first or following up after the turn ended.",
      "Keep an owui_post message self-contained, concise and readable cold in a chat; no preambles.",
      "Pass local file paths via `paths` (e.g. an image/GLB you just generated) to attach them natively; files are uploaded to Open WebUI (10 MiB/file, 25 MiB/message max).",
      "Recent tool activity is attached automatically to the message as a collapsible Activity block; do not duplicate it in text.",
      "Do not narrate progress you will finish in the same turn - post only when the user would otherwise be left waiting.",
    ],
    parameters: Type.Object({
      text: Type.Optional(Type.String({ description: "Message text to append to the user's Pi chat in Open WebUI (optional when attaching files)." })),
      paths: Type.Optional(Type.Array(Type.String({ description: "Local file path(s) to attach to the message (images become native image attachments)." }))),
      files: Type.Optional(Type.Array(Type.String({ description: "Alias for paths." }))),
    }),

    async execute(_toolCallId, params: any, signal, _onUpdate, _ctx) {
      const text = String(params.text || "").trim();
      const rawPaths = [
        ...(Array.isArray(params.paths) ? params.paths : []),
        ...(Array.isArray(params.files) ? params.files : []),
      ].map((p: any) => String(p || "").trim()).filter(Boolean);

      if (!text && rawPaths.length === 0) {
        return { content: [{ type: "text", text: "owui_post needs text and/or file paths" }], details: { ok: false } };
      }

      const files: { name: string; content_type?: string; data_b64: string }[] = [];
      let total = 0;
      for (const path of rawPaths) {
        let buf: Buffer;
        try {
          buf = await readFile(path);
        } catch (error) {
          return {
            content: [{ type: "text", text: `owui_post failed reading ${path}: ${error instanceof Error ? error.message : String(error)}` }],
            details: { ok: false, error: String(error) },
          };
        }
        const name = basename(path);
        if (buf.length > MAX_FILE_BYTES) {
          return {
            content: [{ type: "text", text: `owui_post failed (413): file ${name} is ${buf.length} bytes, exceeds 10 MiB per-file limit` }],
            details: { ok: false, status: 413, error: `file ${name} exceeds 10 MiB per-file limit` },
          };
        }
        total += buf.length;
        if (total > MAX_TOTAL_BYTES) {
          return {
            content: [{ type: "text", text: `owui_post failed (413): files total ${total} bytes, exceeds 25 MiB per-message limit` }],
            details: { ok: false, status: 413, error: "files exceed 25 MiB per-message limit" },
          };
        }
        const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
        const entry: { name: string; content_type?: string; data_b64: string } = { name, data_b64: buf.toString("base64") };
        if (MIME_BY_EXT[ext]) entry.content_type = MIME_BY_EXT[ext];
        files.push(entry);
      }

      const payload: any = {};
      if (text) payload.text = text;
      if (files.length) payload.files = files;
      if (activity.length) payload.activity = activity.slice(-MAX_ACTIVITY_STEPS);

      try {
        const res = await fetch(`${BASE_URL}/v1/notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
          body: JSON.stringify(payload),
          signal,
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            content: [{ type: "text", text: `owui_post failed (${res.status}): ${body.error || body.detail || "unknown error"}` }],
            details: { ok: false, status: res.status, error: body.error || body.detail },
          };
        }
        activity.length = 0;
        const attached = Array.isArray(body.files) ? body.files.length : 0;
        return {
          content: [{
            type: "text",
            text: `posted to Open WebUI Pi chat (chat_id=${body.chat_id || "?"}, message_id=${body.message_id || "?"}${attached ? `, files=${attached}` : ""})`,
          }],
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
