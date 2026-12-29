// A small client for remote MCP servers (Streamable HTTP). The servers are listed in config/mcp.json.
// Only tools that read are allowed: Algoveda places no orders and changes nothing on anyone's server.
import fs from "node:fs";
import path from "node:path";
import { cached, request } from "./http.js";

export interface McpServer { name: string; url: string; about: string; headers?: Record<string, string> }
export interface McpTool { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }; description?: string; inputSchema?: { properties?: Record<string, { type?: string }>; required?: string[] } }

export function servers(): McpServer[] {
  try { return (JSON.parse(fs.readFileSync(path.resolve("config/mcp.json"), "utf8")) as { servers: McpServer[] }).servers; }
  catch (e) { throw new Error(`config/mcp.json could not be read: ${(e as Error).message}`); }
}

const WRITES = /(^|_)(force|place|modify|cancel|delete|create|update|set|add|remove|buy|sell|send|transfer|withdraw|exit|convert|order|orders|gtt|login|execute|exec|run|eval|write|upload|drop|insert|purge|reset|stop|start|kill|deploy|code)(_|$)/i;
export const isReadOnly = (tool: string) => !WRITES.test(tool);

const sessions = new Map<string, Promise<string | null>>();

function server(name: string): McpServer {
  const s = servers().find((x) => x.name === name);
  if (!s) throw new Error(`No MCP server called ${name}. Known: ${servers().map((x) => x.name).join(", ")}`);
  return s;
}

type Reply = { id?: number; result?: unknown; error?: { message: string } };

/** The answer comes as plain JSON or as an event stream, which may hold notifications before the reply. */
export function readReply(body: string, id = 1): Reply {
  if (body.trimStart().startsWith("{")) return JSON.parse(body) as Reply;
  for (const event of body.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("\n").trim();
    if (!data) continue;
    const msg = JSON.parse(data) as Reply;
    if (msg.id === id) return msg;
  }
  throw new Error("the server sent no reply to the request");
}

async function rpc(s: McpServer, method: string, params: unknown, session: string | null, notify = false) {
  const extra = Object.fromEntries(Object.entries(s.headers ?? {}).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_, n: string) => process.env[n] ?? "")]));
  const res = await request(s.url, {
    method: "POST",
    headers: { ...extra, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(session ? { "Mcp-Session-Id": session } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id: 1 }), method, params }),
  }, 30_000);
  const body = await res.text();
  if (notify) return { session: res.headers.get("mcp-session-id"), result: undefined };
  const msg = readReply(body);
  if (msg.error) throw new Error(msg.error.message);
  return { session: res.headers.get("mcp-session-id"), result: msg.result };
}

function open(s: McpServer): Promise<string | null> {
  let p = sessions.get(s.url);
  if (!p) {
    p = (async () => {
      const init = await rpc(s, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "algoveda", version: "0.2.0" } }, null);
      await rpc(s, "notifications/initialized", {}, init.session, true);
      return init.session;
    })();
    sessions.set(s.url, p);
    p.catch(() => sessions.delete(s.url));
  }
  return p;
}

async function send<T>(s: McpServer, method: string, params: unknown): Promise<T> {
  try {
    return (await rpc(s, method, params, await open(s))).result as T;
  } catch (e) {
    sessions.delete(s.url); // the session may have expired: start again next time
    throw e;
  }
}

export const listTools = (name: string) =>
  cached(name, "tools/list", 3600, async () => (await send<{ tools: McpTool[] }>(server(name), "tools/list", {})).tools.filter((t) => isReadOnly(t.name) && t.annotations?.readOnlyHint !== false && !t.annotations?.destructiveHint));

/** Calls a tool and returns its answer, parsed from JSON where it is JSON. */
export async function callTool<T = unknown>(name: string, tool: string, args: Record<string, unknown> = {}, seconds = 60): Promise<T> {
  if (!isReadOnly(tool)) throw new Error(`${tool} is not a read only tool, so Algoveda will not call it`);
  if (!(await listTools(name)).some((t) => t.name === tool)) throw new Error(`${name} offers no read only tool called ${tool}`);
  return cached(name, `${tool} ${JSON.stringify(args)}`, seconds, async () => {
    const r = await send<{ content?: { type: string; text?: string }[]; isError?: boolean }>(server(name), "tools/call", { name: tool, arguments: args });
    const text = (r.content ?? []).map((c) => c.text ?? "").join("\n");
    if (r.isError) throw new Error(text.slice(0, 300) || `${tool} failed`);
    try { return JSON.parse(text) as T; } catch { return text as T; }
  });
}
