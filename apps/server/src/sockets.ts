import type { IncomingMessage, Server } from "node:http";
import { WebSocketServer } from "ws";
import { MAX_MESSAGE_BYTES, type ToServer } from "../../../packages/kit/src/index.ts";
import { type Peer, Rooms } from "./rooms.ts";

const MAX_CONNECTIONS = 5000;
/** A full room has 33. Several rooms may share one address. */
const CONNECTIONS_PER_ADDRESS = 200;
/** A connection that neither hosts nor joins is closed after this. The pages come back by themselves. */
const IDLE_MS = 30_000;
/** With more waiting than this, the other side reads too slowly to play. */
const MAX_WAITING_BYTES = 1_000_000;

function parse(text: string): ToServer | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && "t" in value ? (value as ToServer) : null;
  } catch {
    return null;
  }
}

/** Each server owns its connections. In development Vite handles other upgrade requests. */
export function attachRooms(
  server: Server,
  version: string,
  visitorOf: (request: IncomingMessage) => string,
  dev = false,
) {
  const rooms = new Rooms(Date.now, Number(process.env.MAX_ROOMS) || undefined);
  const connections = new Map<string, number>();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });

  server.on("upgrade", (req, socket, head) => {
    // Vite's own reload socket shares this server in development.
    const path = URL.parse(req.url ?? "/", "http://localhost")?.pathname;
    if (path !== "/ws" && !(process.env.VERCEL && path === "/api/ws")) {
      if (!dev) socket.destroy();
      return;
    }
    const address = visitorOf(req);
    if (sockets.clients.size >= MAX_CONNECTIONS || (connections.get(address) ?? 0) >= CONNECTIONS_PER_ADDRESS) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      connections.set(address, (connections.get(address) ?? 0) + 1);
      const peer: Peer = {
        address,
        send: (message) => {
          if (ws.readyState !== ws.OPEN) return;
          if (ws.bufferedAmount > MAX_WAITING_BYTES) ws.terminate();
          else ws.send(JSON.stringify(message));
        },
        close: () => ws.close(),
      };
      peer.send({ t: "version", version });
      let alive = true;
      let idleSince = Date.now();
      const heartbeat = setInterval(() => {
        if (rooms.has(peer)) idleSince = Date.now();
        if (!alive || Date.now() - idleSince > IDLE_MS) return ws.terminate();
        alive = false;
        ws.ping();
      }, 4000);
      ws.on("pong", () => {
        alive = true;
      });
      ws.on("message", (data) => {
        alive = true;
        const text = String(data);
        if (!rooms.allows(peer, text.length)) return;
        const message = parse(text);
        if (message) rooms.receive(peer, message);
      });
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        clearInterval(heartbeat);
        const left = (connections.get(address) ?? 1) - 1;
        if (left > 0) connections.set(address, left);
        else connections.delete(address);
        rooms.leave(peer);
      });
    });
  });

  const timer = setInterval(() => rooms.sweep(), 30_000).unref();
  server.once("close", () => clearInterval(timer));
  return sockets;
}
