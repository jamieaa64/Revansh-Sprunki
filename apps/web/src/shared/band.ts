import party from "./party.json";

const stems = import.meta.glob<string>("../../local/party/*.wav", { eager: true, query: "?url", import: "default" });
export const BEAT = 60 / 200;
export const PHRASE = 16 * BEAT;
export const CYCLE = 2 * PHRASE;

/** The next take starts on beat 17, even for takes with trailing silence or decay. */
export function pair(ctx: BaseAudioContext, takes: [AudioBuffer, AudioBuffer]) {
  const size = Math.round(ctx.sampleRate * PHRASE);
  const joined = ctx.createBuffer(Math.max(...takes.map((t) => t.numberOfChannels)), size * 2, ctx.sampleRate);
  for (let ch = 0; ch < joined.numberOfChannels; ch++) {
    const out = joined.getChannelData(ch);
    takes.forEach((take, index) => {
      const src = take.getChannelData(ch % take.numberOfChannels);
      const length = Math.min(size, src.length);
      const fade = Math.min(length, Math.round(ctx.sampleRate * 0.004));
      out.set(src.subarray(0, length), size * index);
      for (let i = 0; i < fade; i++) out[size * index + length - 1 - i]! *= i / fade;
    });
  }
  return joined;
}

// Original parts for hosts without local recordings. Each slot has a different
// instrument and rhythm. Both bars of the response land on the same pulse.
const parts: Record<string, [number, string, number[]]> = {
  oren: [55, "kick", [0, 3, 6, 8, 10, 13]],
  raddy: [184, "snare", [2, 6, 10, 13, 14]],
  clukr: [757, "metal", [0, 4, 8, 11, 12, 15]],
  "fun-bot": [73, "break", [0, 1, 2, 5, 6, 8, 10, 11, 13, 14]],
  vineria: [1250, "shake", [1, 3, 4, 5, 7, 9, 11, 12, 13, 15]],
  gray: [55, "bass", [0, 2, 3, 6, 8, 11, 14]],
  brud: [247, "wood", [1, 2, 5, 7, 10, 12, 13, 15]],
  garnold: [440, "pluck", [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 12, 13, 14]],
  owakcx: [196, "rise", [0, 4, 8, 12]],
  sky: [880, "bell", [0, 3, 5, 6, 8, 10, 12, 15]],
  durple: [220, "brass", [0, 2, 4, 7, 8, 9, 12]],
  simon: [440, "square", [0, 1, 3, 5, 7, 8, 11, 13, 15]],
  tunner: [659.255, "whistle", [1, 3, 6, 8, 11, 14]],
  wenda: [220, "chant", [0, 2, 5, 6, 8, 10, 13, 14]],
  pinki: [440, "choir", [0, 4, 7, 10, 12]],
  jevin: [110, "choir", [0, 3, 6, 8, 12]],
  "mr-sun": [329.63, "pluck", [0, 2, 4, 6, 7, 10, 12, 14]],
  "mr-tree": [164.81, "choir", [0, 4, 6, 8, 10, 12, 14]],
  computer: [330, "square", [0, 1, 2, 4, 5, 7, 8, 11, 12, 14]],
  e: [659.25, "bell", [0, 2, 3, 6, 8, 11, 14]],
  j: [329.63, "pluck", [0, 1, 4, 6, 9, 10, 12, 15]],
  "little-rex": [110, "bass", [0, 3, 4, 6, 8, 10, 11, 14]],
};

export function instrumental(ctx: BaseAudioContext, id: string) {
  const [freq, timbre, beats] = parts[id] ?? parts["little-rex"]!;
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.round(rate * PHRASE) * 2, rate);
  const samples = buffer.getChannelData(0);
  let seed = 12345;
  const sin = Math.sin;
  for (let bar = 0; bar < 2; bar++)
    beats.forEach((beat, j) => {
      const start = Math.round((bar * PHRASE + beat * BEAT) * rate);
      const pitches = bar ? [7, 3, 5, 0, 12, 10, 7, 0] : [0, 3, 7, 10, 12, 7, 5, 3];
      const pitch = freq * 2 ** (pitches[j % 8]! / 12);
      const duration = Math.min(1.14, ((beats[j + 1] ?? 16) - beat) * BEAT);
      for (let i = 0; i < Math.round(duration * rate); i++) {
        const t = i / rate;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const noise = seed / 2147483648 - 1;
        const phase = 2 * Math.PI * pitch * t;
        let v = 0;
        switch (timbre) {
          case "break":
          case "kick":
            v =
              timbre === "break" && beat % 4 === 2
                ? noise * Math.exp(-21 * t)
                : sin(340 * t + 18 * (1 - Math.exp(-40 * t))) * Math.exp(-11 * t);
            break;
          case "snare":
            v = (noise + 0.45 * sin(1140 * t)) * Math.exp(-18 * t);
            break;
          case "metal":
            v = (noise * 0.6 + sin(phase * 5.32) * 0.24 + sin(phase * 3) * 0.23) * Math.exp(-8 * t);
            break;
          case "shake":
            v = noise * Math.exp(-42 * t) * 0.8;
            break;
          case "wood":
            v = sin(phase + 0.6 * sin(phase * 2.3)) * Math.exp(-24 * t);
            break;
          case "rise":
            v = sin(phase * (1 + t * 0.36)) * sin((Math.PI * t) / duration) * 0.48;
            break;
          case "bell":
            v = (sin(phase) + 0.26 * sin(phase * 2.02)) * Math.exp(-5 * t) * 0.65;
            break;
          case "bass":
            v = (sin(phase) + 0.4 * sin(phase * 2)) * Math.exp(-4 * t);
            break;
          case "pluck":
            v = sin(phase + sin(phase * 2) * Math.exp(-10 * t)) * Math.exp(-10 * t);
            break;
          case "brass":
            v = Math.tanh(2 * sin(phase) + 0.8 * sin(phase * 2)) * Math.exp(-3 * t);
            break;
          case "square":
            v = Math.tanh(5 * sin(phase)) * 0.48 * Math.exp(-4 * t);
            break;
          case "whistle":
            v = sin(phase + 0.22 * sin(34 * t)) * 0.55 * Math.exp(-2 * t);
            break;
          default:
            v =
              (sin(phase) + 0.53 * sin(phase * 1.007) + 0.21 * sin(phase * 3)) *
              Math.min(1, t * 15) *
              Math.exp(-(timbre === "chant" ? 6 : 1.8) * t) *
              0.58;
        }
        samples[start + i] = v * 0.45 * Math.min(1, t * 400, (duration - t) * 65);
      }
    });
  return buffer;
}

let available: Promise<boolean> | undefined;
async function part(ctx: BaseAudioContext, id: string) {
  const info = party.characters.find((c) => c.id === id)!;
  if (info.dino !== undefined) {
    const stem = stems[`../../local/party/${id}.wav`];
    if (stem) {
      try {
        const r = await fetch(stem);
        if (r.ok) return await ctx.decodeAudioData(await r.arrayBuffer());
      } catch {
        /* Fall back to a rhythm if this browser cannot decode PCM. */
      }
    }
    return instrumental(ctx, id);
  }
  if (info.slot === undefined) return instrumental(ctx, id);
  available ??= fetch("/band")
    .then((r) => r.json())
    .then((enabled) => enabled === true)
    .catch(() => false);
  if (await available) {
    try {
      const take = async (n: number) => {
        const r = await fetch(`/band/${info.slot}-${n}.wav`);
        if (r.status !== 200) throw Error("Missing take");
        return ctx.decodeAudioData(await r.arrayBuffer());
      };
      return pair(ctx, await Promise.all([take(0), take(1)]));
    } catch {
      /* Keep the performance going when a local take is absent. */
    }
  }
  return instrumental(ctx, id);
}

/** One common audio clock. Late downloads cannot start after a different pick or match. */
export class Band {
  private ticket = 0;
  private start: number | null = null;
  private volume: GainNode | null = null;
  private voices: AudioBufferSourceNode[] = [];
  private readonly cache = new Map<string, Promise<AudioBuffer>>();
  private key = "";
  private readonly output: AudioNode;

  constructor(output: AudioNode) {
    this.output = output;
  }

  get seconds() {
    return this.start === null ? null : Math.max(0, this.output.context.currentTime - this.start);
  }

  async play(choices: readonly string[], repeat = false) {
    const ids = [
      ...new Set(
        choices
          .filter((id) => party.characters.some((c) => c.id === id))
          .map((id) => (id === "little-rex" ? "tyrannosaurus" : id)),
      ),
    ].sort();
    if (!repeat && this.key === ids.join(",")) return;
    if (repeat || !ids.length) this.stop();
    if (!ids.length) return;
    this.key = ids.join(",");
    const ticket = ++this.ticket;
    const ctx = this.output.context;
    const buffers = await Promise.all(
      ids.map((id) => {
        if (!this.cache.has(id)) this.cache.set(id, part(ctx, id));
        return this.cache.get(id)!;
      }),
    );
    if (ticket !== this.ticket) return;
    while (this.cache.size > Math.max(8, ids.length)) this.cache.delete(this.cache.keys().next().value!);
    const at = ctx.currentTime + 0.025;
    // Keep playing while a new guest loads, then crossfade at the same point in the two-take loop.
    this.start ??= at;
    const offset = (at - this.start) % CYCLE;
    this.fadeOut(at);
    const bus = ctx.createGain();
    this.volume = bus;
    bus.gain.value = 0;
    bus.gain.setTargetAtTime(0.85 / Math.sqrt(ids.length), at, 0.008);
    bus.connect(this.output);
    this.voices = buffers.map((buffer) => {
      const v = ctx.createBufferSource();
      v.buffer = buffer;
      v.loop = true;
      v.connect(bus);
      v.start(at, offset);
      return v;
    });
  }

  stop() {
    this.ticket++;
    this.key = "";
    this.start = null;
    this.fadeOut(this.output.context.currentTime);
  }

  private fadeOut(now: number) {
    this.volume?.gain.cancelScheduledValues(now);
    this.volume?.gain.setTargetAtTime(0, now, 0.008);
    for (const v of this.voices) v.stop(now + 0.045);
    this.voices = [];
    this.volume = null;
  }
}
