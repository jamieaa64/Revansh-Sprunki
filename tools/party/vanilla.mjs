// Only the Vercel party build includes the original daytime takes.
// Keep the audio outside the fork and never read the host's private BAND_DIR.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { revision } from "./sources.mjs";
import checksums from "./vanilla.json" with { type: "json" };

const output = "apps/web/dist/band";
const source = `https://raw.githubusercontent.com/jamieaa64/SprunkiVR/${revision}/public/band`;
const files = Array.from({ length: 19 }, (_, slot) => [`${slot}-0.wav`, `${slot}-1.wav`]).flat();

async function include(name) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(`${source}/${name}`, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw Error(`Cannot load ${name} (HTTP ${response.status})`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (createHash("sha256").update(bytes).digest("hex") !== checksums[name])
        throw Error(`Unexpected audio in ${name}`);
      await writeFile(`${output}/${name}`, bytes);
      return;
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}

await mkdir(output, { recursive: true });
for (let i = 0; i < files.length; i += 4) await Promise.all(files.slice(i, i + 4).map(include));
console.log(`Verified and included ${files.length} original Vanilla takes from SprunkiVR ${revision}.`);
