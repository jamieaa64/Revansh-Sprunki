// Start pnpm dev, then run node tools/party/playtest.mjs [base URL] [game IDs...].
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const [base = "http://localhost:5173", ...only] = process.argv.slice(2);
const out = "playtest-output/party";
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  tv.on("pageerror", (error) => errors.push(error.message));
  // Watch only the game's scene. A model in the shared strip, lobby or podium must never pass this test.
  await tv.addInitScript(() => {
    window.__THREE_DEVTOOLS__ = new EventTarget();
    window.__THREE_DEVTOOLS__.addEventListener("observe", ({ detail: scene }) => {
      if (!scene.isScene) return;
      const after = scene.onAfterRender;
      scene.onAfterRender = function (renderer, ...args) {
        after.call(this, renderer, ...args);
        if (renderer.domElement.closest(".game")) window.playScene = scene;
      };
    });
  });
  await tv.goto(new URL("/?length=quick", base).href);
  await tv.keyboard.press("Enter");
  await tv.waitForFunction(() => window.__gamerr?.phase === "lobby");
  const ids = await tv.evaluate(async () => {
    const { GAMES } = await import("/src/tv/games.ts");
    window.games = GAMES;
    return GAMES.map((g) => g.id);
  });
  assert.ok(ids.length);
  for (const id of only.length ? only : ids) {
    assert.ok(ids.includes(id), id);
    await tv.evaluate((id) => {
      const s = window.__gamerr.session;
      s.toLobby();
      s.game = window.games.find((g) => g.id === id);
      for (let i = 0; i < 8; i++) {
        if (i < s.game.players.max) s.seat(i, `Player ${i + 1}`, "on");
        else if (s.people[i]) s.seat(i, "", "gone");
      }
      s.people[0].avatar = "pinki";
      s.seed = 5;
      s.start();
      window.playScene = null;
      s.enter("playing");
    }, id);
    await tv.waitForFunction(() => {
      const tv = window.__gamerr;
      return (
        tv.ready &&
        document.querySelectorAll(".players-strip .has-model").length === tv.session.match.setup.seats.length
      );
    });
    await tv.evaluate(() => {
      const s = window.__gamerr.session;
      const m = s.match;
      for (const { id } of m.setup.seats) m.botSeats.add(id);
      while (!m.result && m.seconds < 7)
        m.step(
          () => s.people[0].input.take(),
          () => {},
        );
    });
    const check = await tv
      .waitForFunction(
        () => {
          const s = window.__gamerr.session;
          const ids = new Set(s.match.setup.seats.map(({ id }) => s.avatarFor(id)));
          const models = new Set();
          window.playScene?.traverseVisible((node) => {
            if (ids.has(node.name)) models.add(node.name);
          });
          if (models.size) return `${models.size} models`;
          // Portraits are transparent until the first successful render of their GLB.
          const drawings = [...document.querySelectorAll(".game canvas[aria-hidden=true]")].filter((canvas) => {
            if (!canvas.checkVisibility({ opacityProperty: true })) return false;
            const ctx = canvas.getContext("2d");
            return ctx?.getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 0);
          });
          return drawings.length && `${drawings.length} portraits`;
        },
        null,
        { timeout: 12000 },
      )
      .catch(() => null);
    await tv.screenshot({ path: `${out}/${id}.png` });
    if (!check) errors.push(`${id} showed no in-game character`);
    console.log(id, check ? await check.jsonValue() : "FAIL");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
