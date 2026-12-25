import type { IncomingMessage, ServerResponse } from "node:http";

export default function info(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("cache-control", "no-store");
  const key = new URL(req.url ?? "/", "http://localhost").searchParams.get("key");
  if (key === "health") return res.end("ok");
  if (key === "music") return res.writeHead(204).end();
  res.setHeader("content-type", "application/json");
  if (key === "band") return res.end("true");
  if (key === "address") return res.end(JSON.stringify({ local: null }));
  if (key === "home") return res.end(JSON.stringify({ public: true, homes: [] }));
  return res.end("null");
}
