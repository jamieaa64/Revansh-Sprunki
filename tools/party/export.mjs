// The fork's build-time adapter. The website loads only the exported artwork.
// Use a known revision of the author's public model sources. Do not run pack uploads as code.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createCanvas, Path2D } from "@napi-rs/canvas";
import * as T from "three";

// The supplied computer and visitor rigs paint their displays and faces on a canvas.
globalThis.document = {
  createElement: () => {
    const canvas = createCanvas(1, 1);
    // Avoid treating the native data() method as a Three.js raw pixel array.
    Object.defineProperty(canvas, "data", { value: undefined });
    return canvas;
  },
};
globalThis.HTMLCanvasElement = createCanvas(1, 1).constructor;
globalThis.Path2D = Path2D;

import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { revision, sources } from "./sources.mjs";

const output = "apps/web/local/party";
const snapshot = await mkdtemp("node_modules/.party-");
const base = `https://raw.githubusercontent.com/jamieaa64/SprunkiVR/${revision}/src/`;

async function prepare([path, expected]) {
  const url = base + path;
  let input;
  if (process.env.SPRUNKIVR_SRC) {
    input = await readFile(join(process.env.SPRUNKIVR_SRC, path), "utf8");
  } else {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`${url} returned ${response.status}`);
    input = await response.text();
  }
  if (createHash("sha256").update(input).digest("hex") !== expected) throw Error(`Unexpected source: ${path}`);
  // Resolve the extensionless TypeScript imports in this pinned snapshot.
  const js = path.endsWith(".ts") ? stripTypeScriptTypes(input) : input;
  const result = js.replace(/from '([.][^']+?)(?:\.mjs)?'/g, "from '$1.mjs'");
  await writeFile(join(snapshot, path.replace(/\.ts$/, ".mjs")), result);
}

// GLB has no custom GLSL materials. Bake the resting eyes onto the original
// curved meshes as vertex colours, retaining each character's eyelid angle.
function bakeEyes(mesh) {
  const direction = mesh.geometry.attributes.eyeDirection;
  if (!direction) return;
  const { lid, pupil, color } = mesh.material;
  const ink = new T.Color("#0e0b15");
  const white = new T.Color("#fffefa");
  const colors = [];
  for (let i = 0; i < direction.count; i++) {
    const x = direction.getX(i),
      y = direction.getY(i),
      z = direction.getZ(i),
      side = direction.getW(i);
    const front = (x * side * pupil.w + z) / Math.hypot(1, pupil.w);
    const iris = front > (side < 0 ? pupil.x : pupil.y) && front < pupil.z;
    const edge = y * lid.x + z * lid.y;
    const paint = edge >= 0 && z > 0.345 ? color : edge < -0.055 && !iris && z > 0.38 ? white : ink;
    colors.push(...paint.toArray());
  }
  mesh.geometry = mesh.geometry.clone();
  mesh.geometry.deleteAttribute("eyeDirection");
  mesh.geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  mesh.material = new T.MeshStandardMaterial({ vertexColors: true });
}

// Three uses this browser API to collect the binary buffer.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

// Sample the pinned performance as ordinary GLB keyframes. The browser never
// needs the generator. Scale hidden mouth shapes to zero for the rest pose.
function performanceClip(rig) {
  const nodes = [];
  rig.root.traverse((node) => nodes.push(node));
  const values = (node) => [
    node.position.toArray(),
    node.quaternion.toArray(),
    node.visible ? node.scale.toArray() : [0, 0, 0],
  ];
  const rest = nodes.map(values);
  const times = Array.from({ length: 193 }, (_, i) => i / 20);
  const frames = times.map((t) => {
    const pulse = Math.exp(-9 * (t % 0.3));
    rig.animate(t % 9.6, 0.09 + 0.91 * pulse, true);
    return nodes.map(values);
  });
  const tracks = [];
  nodes.forEach((node, i) => {
    node.name ||= `part${i}`;
    node.visible = true;
    node.position.fromArray(rest[i][0]);
    node.quaternion.fromArray(rest[i][1]);
    node.scale.fromArray(rest[i][2]);
    for (const [axis, property] of ["position", "quaternion", "scale"].entries()) {
      const samples = frames.map((frame) => frame[i][axis]);
      if (samples.every((v) => v.every((n, k) => Math.abs(n - rest[i][axis][k]) < 1e-6))) continue;
      const Track = axis === 1 ? T.QuaternionKeyframeTrack : T.VectorKeyframeTrack;
      tracks.push(
        new Track(
          `${node.name}.${property}`,
          times,
          samples.flat(),
          axis === 2 ? T.InterpolateDiscrete : T.InterpolateLinear,
        ),
      );
    }
  });
  return new T.AnimationClip("perform", 9.6, tracks);
}

try {
  await mkdir(join(snapshot, "characters"));
  await Promise.all(Object.entries(sources).map(prepare));
  const source = (name) => import(pathToFileURL(join(snapshot, `${name}.mjs`)).href);
  const { dayFigure } = await source("characters/day");
  const { dinosaur, meteorRig } = await source("characters/dinosaur");
  const { visitor, littleRex } = await source("characters/friends");
  const { renderDinosaur, sampleRate } = await source("dino-audio");
  const { dinosaurs, meteor } = await source("characters/dinosaurs");
  const { cast } = await source("characters/catalog");
  await mkdir(output, { recursive: true });
  const { characters } = JSON.parse(await readFile("apps/web/src/shared/party.json", "utf8"));
  for (const { id, slot, dino, visitor: guest } of characters) {
    let rig;
    if (guest) {
      const root = new T.Group();
      const dance = id === "little-rex" ? littleRex(root) : visitor(root, id === "e");
      rig = {
        root,
        animate: (t, energy) => dance(t, Math.sin((Math.PI * t) / 0.3) * 0.72, energy > 0 && t % 4.8 < 1.4, false),
      };
    } else if (dino !== undefined) {
      if ([...dinosaurs, meteor][dino].name.toLowerCase() !== id) throw Error(`Dinosaur slot mismatch: ${id}`);
      rig = id === "meteor" ? meteorRig() : dinosaur(dino);
      // Only the original instrumental stem. Never export the calls or the blended track.
      const [, music] = renderDinosaur(dino);
      await writeFile(join(output, `${id}.wav`), wav(music, sampleRate));
    } else {
      if (cast[slot].id !== id) throw Error(`Vanilla slot mismatch: ${id}`);
      rig = dayFigure(id);
    }
    rig.animate(guest ? 0.2 : 0, 0, true, { talking: false, kiss: 0 });
    rig.root.traverse((node) => {
      if (!node.isMesh) return;
      bakeEyes(node);
      if (node.material.isShaderMaterial) {
        const face = node.material.uniforms.portrait?.value;
        node.material = new T.MeshStandardMaterial(face ? { map: face } : { vertexColors: true });
      }
    });
    const clip = performanceClip(rig);
    rig.animate(0, 0, true, { talking: false, kiss: 0 });
    const scene = new T.Scene();
    scene.add(rig.root);
    const file = await new GLTFExporter().parseAsync(scene, {
      binary: true,
      animations: clip.tracks.length ? [clip] : [],
    });
    await writeFile(join(output, `${id}.glb`), new Uint8Array(file));
  }
  console.log(`Exported ${characters.length} daytime figures from SprunkiVR ${revision}.`);
} finally {
  await rm(snapshot, { recursive: true, force: true });
}

/** Mono 16-bit PCM, kept outside the source tree with the generated models. */
function wav(samples, rate) {
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(data.length - 44, 40);
  for (const [i, x] of samples.entries())
    data.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, x))), 44 + i * 2);
  return data;
}
