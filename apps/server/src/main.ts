import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { homeAddress, homeHost, isAtHome, visitorAddress } from "./address.ts";
import { appIn } from "./app-file.ts";
import { answerChecks, Homes, newProof, readHome, TELL_EVERY, tellPublicServer } from "./homes.ts";
import { readRange } from "./range.ts";
import { attachRooms } from "./sockets.ts";

const root = resolve(import.meta.dirname, "../../..");
const dev = process.argv.includes("--dev");
const port = Number(process.env.PORT ?? 5173);
/** Set this only behind a proxy that writes X-Forwarded-For itself. */
const behindProxy = process.env.TRUST_PROXY === "1";

/** The server for people who host nothing. This one tells it where it is at home, so that TVs there find it. */
const publicServer = process.env.PUBLIC_SERVER ? URL.parse(process.env.PUBLIC_SERVER) : null;

/** Beside the TV page at "/". Each has its .html in apps/web. */
const PAGES = ["/play", "/app", "/host"];

const homes = new Homes();
const proof = newProof();
/** The address that a device at home used to open this server. A container has no other way to know it. */
let reachedAt: string | null = null;
const server = createServer();
const dist = join(root, "apps/web/dist");
const appFolder = process.env.APP_DIR || join(root, "local/app");
const pages = dev ? await vitePages() : builtPages(dist);
const version = dev ? "dev" : versionOf(dist);

server.on("request", (req, res) => {
  const path = pathOf(req);
  if (path === null) {
    res.statusCode = 400;
    return res.end();
  }
  if (path === "/health") return res.end("ok");
  if (!req.headers["x-forwarded-for"]) reached(homeHost(req.headers.host));
  if (path === "/address") {
    res.setHeader("content-type", "application/json");
    // Visitors from the internet have no use for it, and it is nobody's business there.
    const visitor = behindProxy && req.headers["x-forwarded-for"];
    return res.end(JSON.stringify({ local: visitor ? null : homeAddress() }));
  }
  if (path === "/app.json" || path === "/app.apk") return sendApp(path, res);
  // Local operators can mount only the Phase 1 takes. No directory listing,
  // arbitrary paths or automatic download of recordings in a public build.
  if (path === "/band") {
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    return res.end(JSON.stringify(!!process.env.BAND_DIR));
  }
  if (process.env.BAND_DIR && /^\/band\/(?:[0-9]|1[0-8])-[01]\.wav$/.test(path)) {
    try {
      const bytes = readFileSync(join(process.env.BAND_DIR, path.slice(6)));
      res.setHeader("content-type", "audio/wav");
      res.setHeader("cache-control", "private, no-store");
      return res.end(bytes);
    } catch {
      res.statusCode = 204;
      return res.end();
    }
  }
  if (path === "/music") return sendMusic(req, res);
  if (path === "/home") return void home(req, res);
  pages(req, res);
});

/** Only a server that sees real internet addresses can tell which visitors share a home. */
async function home(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const visitor = visitorOf(req);
  if (req.method === "POST") {
    // Browsers always send an origin here. No page may do this in the name of its visitors.
    const told = behindProxy && !req.headers.origin && homes.tell(visitor, (await readHome(req)) ?? "");
    res.statusCode = told ? 204 : 400;
    res.setHeader("connection", "close");
    res.end();
    return;
  }
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  const isPublic = behindProxy && Boolean(req.headers["x-forwarded-for"]) && !isAtHome(visitor);
  res.end(
    JSON.stringify(
      isPublic ? { public: true, homes: homes.of(visitor) } : { public: false, other: publicServer?.origin ?? null },
    ),
  );
}

const sockets = attachRooms(server, version, visitorOf, dev);

setInterval(() => {
  homes.sweep();
}, 30_000).unref();

if (publicServer) answerChecks(port, proof);
setTimeout(tell, 1000).unref();
setInterval(tell, TELL_EVERY).unref();

function reached(at: string | null): void {
  if (!at) return;
  const first = reachedAt === null;
  reachedAt = at;
  if (first) tell();
}

function tell(): void {
  if (!publicServer) return;
  const known = homeAddress();
  const at = reachedAt ?? (known && homeHost(`${known}:${port}`));
  if (at) tellPublicServer(publicServer, `${at} ${proof}`);
}

// The rooms live in memory. TVs and phones come back by themselves and rebuild them on the new server.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    for (const ws of sockets.clients) ws.close(1012);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}

server.listen(port, () => {
  const address = homeAddress() ?? "<address of this computer>";
  console.log(`\nRevansh is running.\n  TV:     http://localhost:${port}`);
  console.log(`  Or:     http://${address}:${port}  (from a TV on the same network)`);
  console.log("  Phones: scan the code on the TV\n");
  if (publicServer) {
    console.log(`TVs at home that open ${publicServer.host} switch to this server. For that, it tells`);
    console.log("that server its address at home, once a minute. Start with PUBLIC_SERVER= to switch it off.\n");
  }
});

function visitorOf(req: IncomingMessage): string {
  return visitorAddress(behindProxy ? req.headers["x-forwarded-for"] : undefined, req.socket.remoteAddress);
}

/** Null for an address that is none, such as "//". */
function pathOf(req: IncomingMessage): string | null {
  return URL.parse(req.url ?? "/", "http://localhost")?.pathname ?? null;
}

/** The Android TV app: which version there is, or the file itself. */
function sendApp(path: string, res: ServerResponse): void {
  const app = appIn(appFolder);
  // A proxy in between would go on handing out the old version.
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  if (path === "/app.json") {
    // Null, not 404: browsers log a 404 as an error, and most servers have no app.
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(app && { version: app.version, code: app.code }));
    return;
  }
  try {
    if (!app) throw new Error("no app");
    const file = readFileSync(app.file);
    res.setHeader("content-type", "application/vnd.android.package-archive");
    res.setHeader("content-disposition", `attachment; filename="revansh-tv-${app.version}.apk"`);
    res.end(file);
  } catch {
    res.statusCode = 404;
    res.end("Not found");
  }
}

/** What the TV page plays between games, when this server has such a file. It is for playing, not for opening. */
function sendMusic(req: IncomingMessage, res: ServerResponse): void {
  let file: Buffer | null = null;
  try {
    if (req.headers["sec-fetch-dest"] !== "document") file = readFileSync(join(appFolder, "music/music.mp3"));
  } catch {
    // Most servers have none.
  }
  res.setHeader("x-content-type-options", "nosniff");
  if (!file) {
    // Not 404: browsers log that as an error.
    res.statusCode = 204;
    res.setHeader("cache-control", "no-store");
    return void res.end();
  }
  res.setHeader("content-type", "audio/mpeg");
  res.setHeader("cache-control", "public, max-age=86400");
  // Browsers need parts of a file to repeat it, and Safari plays none without them.
  res.setHeader("accept-ranges", "bytes");
  const range = readRange(req.headers.range, file.length);
  if (range) {
    res.statusCode = 206;
    res.setHeader("content-range", `bytes ${range.start}-${range.end}/${file.length}`);
    file = file.subarray(range.start, range.end + 1);
  }
  res.setHeader("content-length", file.length);
  res.end(req.method === "HEAD" ? undefined : file);
}

async function vitePages() {
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    root: join(root, "apps/web"),
    appType: "mpa",
    server: { middlewareMode: true, ws: { server } },
  });
  return (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (PAGES.includes(path)) req.url = (req.url as string).replace(path, `${path}.html`);
    vite.middlewares(req, res);
  };
}

/** The two pages name their scripts by content, so they change whenever anything in a build does. */
function versionOf(folder: string): string {
  const hash = createHash("sha256");
  for (const page of ["index.html", "play.html"]) hash.update(readFileSync(join(folder, page)));
  return hash.digest("base64url").slice(0, 12);
}

function builtPages(folder: string) {
  if (!existsSync(folder)) {
    console.error("Nothing is built yet. Run: pnpm build");
    process.exit(1);
  }
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".txt": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".woff2": "font/woff2",
    ".wasm": "application/wasm",
    ".glb": "model/gltf-binary",
    ".wav": "audio/wav",
    ".webmanifest": "application/manifest+json",
  };
  // The whole site is a few megabytes, so each file is read and packed once.
  const cache = new Map<string, { plain: Buffer; packed: Buffer | null }>();
  const load = (file: string) => {
    let entry = cache.get(file);
    if (!entry) {
      const plain = readFileSync(file);
      const text = /\.(html|js|css|json|txt|svg|webmanifest|wasm|glb)$/.test(file);
      entry = { plain, packed: text ? gzipSync(plain) : null };
      cache.set(file, entry);
    }
    return entry;
  };
  return (req: IncomingMessage, res: ServerResponse) => {
    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
    } catch {
      res.statusCode = 400;
      return res.end();
    }
    const name = path === "/" ? "/index.html" : PAGES.includes(path) ? `${path}.html` : path;
    const file = normalize(join(folder, name));
    const type = types[extname(file)];
    if (!file.startsWith(folder + sep) || !type || !existsSync(file)) {
      res.statusCode = 404;
      return res.end("Not found");
    }
    res.setHeader("content-type", type);
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader(
      "content-security-policy",
      "default-src 'self'; connect-src 'self' blob: ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader("cache-control", name.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
    res.setHeader("vary", "accept-encoding");
    const { plain, packed } = load(file);
    if (packed && String(req.headers["accept-encoding"] ?? "").includes("gzip")) {
      res.setHeader("content-encoding", "gzip");
      return res.end(packed);
    }
    res.end(plain);
  };
}
