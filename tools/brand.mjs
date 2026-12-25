#!/usr/bin/env node
// Draws the logo and writes every file that shows it: web, icons, Android TV.
// Usage: node tools/brand.mjs. Change NAME or a colour here, never the files it writes.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { chromium } from "playwright";

const NAME = "revansh";
const TITLE = NAME[0].toUpperCase() + NAME.slice(1);
// Plum Night. The same values as apps/web/src/shared/base.css, plus the crew.
const PAPER = "#fff1de";
const INK = "#1d0a29";
const GROUND = "#2a0f3a";
const WHITE = "#ffffff";
const ORANGE = "#ff6b3d";
const MINT = "#3fdcae";
const YELLOW = "#ffc83d";
const PINK = "#ff4a7d";
const DEEP_PINK = "#b52b58";

const root = resolve(import.meta.dirname, "..");

/** A drawing is a list of [fill, path]. Paths use the even-odd rule, so an inner outline is a hole. */
const n = (value) => String(Math.round(value * 100) / 100);
const circle = (x, y, r) => `M${n(x - r)} ${n(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

/** A polygon with rounded corners. */
function soft(points, r) {
  const toward = ([x, y], [u, v]) => {
    const far = Math.hypot(u - x, v - y);
    return `${n(x + ((u - x) / far) * r)} ${n(y + ((v - y) / far) * r)}`;
  };
  const corner = (p, i) => {
    const before = points[(i + points.length - 1) % points.length];
    const after = points[(i + 1) % points.length];
    return `${i ? "L" : "M"}${toward(p, before)}Q${n(p[0])} ${n(p[1])} ${toward(p, after)}`;
  };
  return `${points.map(corner).join("")}z`;
}

// Letters stand on y = 100 and are 100 high without their stems. Each returns its width and its drawing.
const letters = {
  p: (x, fill) => [106, [[fill, `M${x} 0h34v6a50 50 0 1 1 0 88v42H${x}z${circle(x + 55, 50, 19)}`]]],
  u: (x, fill) => [98, [[fill, `M${x} 0h34v52a15 15 0 0 0 30 0V0h34v51a49 49 0 0 1-98 0z`]]],
  k: (x, fill) => [104, [[fill, `M${x}-40h34v74L${x + 62} 0h41l-40 46 42 54H${x + 63}l-29-40v40H${x}z`]]],
  i: (x, fill) => [36, [[fill, `M${x} 0h36v100h-36z${circle(x + 18, -25, 18)}`]]],
  r: (x, fill) => [68, [[fill, `M${x} 0h34v12a42 42 0 0 1 34-13v35a31 31 0 0 0-34 31v35h-34z`]]],
  v: (x, fill) => [112, [[fill, `M${x} 0h37l19 54l19-54h37l-38 100h-36z`]]],
  n: (x, fill) => [98, [[fill, `M${x} 0h34v7a46 46 0 0 1 64 42v51h-34v-46a15 15 0 0 0-30 0v46h-34z`]]],
  h: (x, fill) => [98, [[fill, `M${x}-40h34v47a46 46 0 0 1 64 42v51h-34v-46a15 15 0 0 0-30 0v46h-34z`]]],
  s: (x, fill) => [
    81,
    [
      [
        fill,
        `M${x + 78} 0h-46.5a31.5 31.5 0 0 0 0 63h18a5.5 5.5 0 0 1 0 11h-46v26h46a31.5 31.5 0 0 0 0-63h-18a5.5 5.5 0 0 1 0-11h46.5z`,
      ],
    ],
  ],
  /** A face that glares to the right: the hole of the letter is an eye, and the gap is a mouth. */
  e: (x) => [
    100,
    [
      [ORANGE, `M${x + 50} 0a50 50 0 0 1 49.6 56H${x + 55}a6.5 6.5 0 0 0 0 13H${n(x + 96.2)}a50 50 0 1 1-46.2-69z`],
      [WHITE, `M${x + 25} 44a26 26 0 0 1 52 0z`],
      [INK, circle(x + 62, 34.5, 9.5)],
      [ORANGE, `M${x + 20} 12h61v20z`],
    ],
  ],
  /** Its rival glares back. */
  a: (x) => [
    108,
    [
      [MINT, `M${x + 50} 0a50 50 0 1 0 22 95v5h36V0h-36v5a50 50 0 0 0-22-5z`],
      [WHITE, `M${x + 23} 59a26 26 0 0 1 52 0z`],
      [INK, circle(x + 38, 49.5, 9.5)],
      [MINT, `M${x + 80} 27h-61v20z`],
    ],
  ],
};

/** The name. The v stands between the two rivals, as in "versus". */
function wordmark(fill, name = NAME) {
  const parts = [];
  let x = 0;
  for (const [i, letter] of [...name].entries()) {
    if (letter === "v") x -= 7;
    const [width, drawing] = letters[letter](x, Array.isArray(fill) ? fill[i] : fill);
    parts.push(...drawing);
    x += width + (letter === "v" ? 0 : 7);
  }
  return { box: [0, -40, x - 7, 140], parts };
}

const eyes = (x, y, lookX, lookY) =>
  [-11, 11].flatMap((side) => [
    [WHITE, circle(x + side, y, 10)],
    [INK, circle(x + side + lookX, y + lookY, 5.4)],
  ]);

const SOFA =
  "M8 104a16 16 0 0 1 32 0v26h120v-26a16 16 0 0 1 32 0v50a14 14 0 0 1-14 14h-12v12h-18v-12H52v12H34v-12H22a14 14 0 0 1-14-14z";
const BACK = "M30 96a18 18 0 0 1 18-18h104a18 18 0 0 1 18 18v40H30z";
const TRIANGLE = soft(
  [
    [63, 14],
    [103, 136],
    [23, 136],
  ],
  14,
);
const SQUARE = soft(
  [
    [124, 50],
    [174, 45],
    [180, 136],
    [120, 136],
  ],
  10,
);
const BALL = circle(101, 68, 32);

/** Two rivals on one sofa, and the friend who has to sit between them, in a box of 200 by 200. */
const mark = [
  [DEEP_PINK, BACK],
  [ORANGE, TRIANGLE],
  ...eyes(62, 101, 4, 1),
  [ORANGE, "M42 86h42l4 17L39 91z"],
  [MINT, SQUARE],
  ...eyes(147, 90, -4, 1),
  [MINT, "M172 74h-48l-1 19l49-13z"],
  [YELLOW, BALL],
  ...eyes(101, 62, 0, 4),
  [PINK, SOFA],
];

const svg = (box, parts, extra = "", title = TITLE, above = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(" ")}"${extra}><title>${title}</title>${above}${paths(parts)}</svg>\n`;
const paths = (parts) => parts.map(([fill, d]) => `<path fill="${fill}" fill-rule="evenodd" d="${d}"/>`).join("");

/** An Android vector. `scale` and the shift place the drawing in the picture. */
function vector(width, height, viewWidth, viewHeight, { scale = 1, x = 0, y = 0 }, parts) {
  const paths = parts.map(
    ([fill, d]) =>
      `        <path\n            android:fillColor="${fill}"\n            android:fillType="evenOdd"\n            android:pathData="${d}" />`,
  );
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by tools/brand.mjs. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${width}dp"
    android:height="${height}dp"
    android:viewportWidth="${viewWidth}"
    android:viewportHeight="${viewHeight}">
    <group
        android:scaleX="${scale}"
        android:scaleY="${scale}"
        android:translateX="${x}"
        android:translateY="${y}">
${paths.join("\n")}
    </group>
</vector>
`;
}

async function save(path, content) {
  const file = resolve(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
  console.log(path);
}

const light = wordmark(PAPER);
const [left, top, width, height] = light.box;
const res = "apps/tv-android/src/main/res";
// The party edition stacks its name above the original lettering on the web.
const party = wordmark([ORANGE, PINK, YELLOW, MINT, "#62d5ff", "#cb96ff", PAPER], "sprunki");
const above = `<g transform="translate(${n((width - party.box[2] * 0.68) / 2)} -103) scale(.68)">${paths(party.parts)}</g>`;
await save("apps/web/src/shared/wordmark.svg", svg([0, -134, width, 234], light.parts, "", "Sprunki Revansh", above));
if (process.argv.includes("--web-wordmark")) process.exit(0);
await save(
  "docs/images/logo.svg",
  svg([-60, -100, width + 120, 260], [[GROUND, `M-60-100h${width + 120}v260H-60z`], ...light.parts]),
);
await save("apps/web/public/icon.svg", svg([0, 0, 200, 200], mark));
await save(
  `${res}/drawable/wordmark.xml`,
  vector(Math.round((width / height) * 40), 40, width, height, { x: -left, y: -top }, light.parts),
);
// Launchers cut an adaptive icon to a circle of 66 in a picture of 108.
await save(`${res}/drawable/mark.xml`, vector(108, 108, 108, 108, { scale: 0.29, x: 25, y: 25 }, mark));
const friends = [TRIANGLE, SQUARE, BALL, SOFA].map((d) => ["#fff", d]);
await save(`${res}/drawable/mark_mono.xml`, vector(108, 108, 108, 108, { scale: 0.29, x: 25, y: 25 }, friends));

const browser = await chromium.launch();
async function picture(path, w, h, body) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(
    `<style>body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4vh;background:${GROUND}}svg{display:block}</style>${body}`,
  );
  await save(path, await page.screenshot());
  await page.close();
}
for (const size of [192, 512]) {
  // Phones may cut the outer tenth of a maskable icon.
  await picture(`apps/web/public/icon-${size}.png`, size, size, svg([0, 0, 200, 200], mark, ` width="${size * 0.72}"`));
}
for (const [folder, w] of [
  ["xhdpi", 320],
  ["xxxhdpi", 640],
]) {
  await picture(
    `${res}/drawable-${folder}/banner.png`,
    w,
    (w * 9) / 16,
    svg([0, 18, 200, 164], mark, ` height="${w * 0.25}"`) + svg(light.box, light.parts, ` width="${w * 0.66}"`),
  );
}
await browser.close();
