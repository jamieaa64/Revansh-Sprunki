import { createServer } from "node:http";
import { visitorAddress } from "../apps/server/src/address.ts";
import { attachRooms } from "../apps/server/src/sockets.ts";

// All TV and phone connections use the same function and region. As on a home
// server, rooms are in memory. Different instances cannot share a room.
const server = createServer((_req, res) => {
  res.writeHead(426).end();
});
attachRooms(server, process.env.VERCEL_GIT_COMMIT_SHA ?? "local", (req) =>
  visitorAddress(req.headers["x-forwarded-for"], req.socket.remoteAddress),
);
export default server;
