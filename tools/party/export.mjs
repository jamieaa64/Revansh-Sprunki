// The fork's build-time adapter. The website loads only the exported artwork.
// Use a known revision of the author's public model sources. Do not run pack uploads as code.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as T from "three";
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

try {
  await mkdir(join(snapshot, "characters"));
  await Promise.all(Object.entries(sources).map(prepare));
  const { dayFigure } = await import(pathToFileURL(join(snapshot, "characters/day.mjs")).href);
  await mkdir(output, { recursive: true });
  const { characters } = JSON.parse(await readFile("apps/web/src/shared/party.json", "utf8"));
  for (const { id } of characters) {
    const rig = dayFigure(id);
    rig.animate(0, 0, true, { talking: false, kiss: 0 });
    rig.root.traverseVisible((node) => {
      if (node.isMesh) bakeEyes(node);
    });
    const scene = new T.Scene();
    scene.add(rig.root);
    const file = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true });
    await writeFile(join(output, `${id}.glb`), new Uint8Array(file));
  }
  console.log(`Exported ${characters.length} daytime figures from SprunkiVR ${revision}.`);
} finally {
  await rm(snapshot, { recursive: true, force: true });
}
