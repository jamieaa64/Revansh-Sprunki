import type { Audio } from "@gamerr/kit/audio";
import { type Quality, Stage } from "@gamerr/kit/stage";
import {
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DynamicDrawUsage,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import { Dancers, seatX } from "./dancers.ts";
import { Hero } from "./hero.ts";
import { PartyPack } from "./packs/party.ts";
import type { Rhythm } from "./rhythm.ts";

/** What the lobby knows about one seat. */
export interface Guest {
  color: string;
  connected: boolean;
}

const GROUND = "#2a0f3a";
const GROUND_2 = "#38174b";
const HERO = new Vector3(8.1, 0, -6.5);
const PLINTH = 1.7;
const BARS = 44;
const BITS = 160;
const RINGS = 10;
const BULBS = 22;

const at = new Vector3();
const size = new Vector3();
const turn = new Quaternion();
const matrix = new Matrix4();
const color = new Color();
const UP = new Vector3(0, 1, 0);
const GONE = new Matrix4().makeScale(0, 0, 0);

interface Bit {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spin: number;
  left: number;
}

interface Ring {
  mesh: Mesh;
  material: MeshBasicMaterial;
  age: number;
  size: number;
}

/**
 * Nothing in it may flash, because some people get seizures from that. Light only moves or swells, on a small part of
 * the picture, and at most 140 times a minute.
 *
 * The lobby in 3D: a dance floor with a figure for every seat, and the picked game on a turntable. */
export class Show {
  readonly stage: Stage;
  private readonly scene = new Scene();
  // Every figure in the front row stands above its name in the page, so this camera never moves.
  private readonly camera = new PerspectiveCamera(30, 16 / 9, 1, 90);
  private readonly pack = new PartyPack();
  private readonly dancers = new Dancers(this.pack);
  private readonly hero: Hero;
  private readonly floor: ShaderMaterial;
  private readonly sky: ShaderMaterial;
  private readonly bars: InstancedMesh<BoxGeometry, ShaderMaterial>;
  private readonly heights = new Float32Array(BARS);
  private readonly spectrum = new Uint8Array(256);
  private readonly bulbs: InstancedMesh;
  private readonly shadows: InstancedMesh;
  private readonly bits: InstancedMesh;
  private readonly flying: Bit[] = Array.from({ length: BITS }, () => ({
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    spin: 0,
    left: 0,
  }));
  private nextBit = 0;
  private readonly rings: Ring[] = [];
  private nextRing = 0;
  private readonly tone = new Color("#ff6b3d");
  private readonly wantedTone = new Color("#ff6b3d");
  private readonly things: { dispose(): void }[] = [];
  private readonly rhythm: Rhythm;
  private readonly audio: Audio;
  private readonly calm: boolean;
  private lastBeat = 0;
  /** 0 to 1. The lights come on when the lobby opens. */
  private light = 0;

  constructor(root: HTMLElement, quality: Quality, rhythm: Rhythm, audio: Audio, calm: boolean) {
    this.rhythm = rhythm;
    this.audio = audio;
    this.calm = calm;
    this.stage = new Stage(root, quality);
    // Soft discs under the figures do. A shadow map would cost more than everything else here.
    this.stage.renderer.shadowMap.enabled = false;
    const { scene, camera } = this;
    camera.position.set(0, 5.5, 20);
    camera.rotation.x = (-4 * Math.PI) / 180;
    scene.background = new Color(GROUND);
    scene.fog = new Fog(GROUND, 30, 70);
    const key = new DirectionalLight("#fff1de", 2.6);
    key.position.set(-5, 9, 12);
    scene.add(key, new HemisphereLight("#d9c4ff", "#6a3348", 1.7));

    this.sky = this.keep(skyMaterial());
    const sky = new Mesh(this.keep(new PlaneGeometry(80, 40)), this.sky);
    sky.position.set(0, 8, -45);
    // Last, so that nothing is coloured twice.
    sky.renderOrder = 2;
    this.floor = this.keep(floorMaterial());
    const floor = new Mesh(this.keep(new PlaneGeometry(70, 50).rotateX(-Math.PI / 2)), this.floor);
    floor.position.z = -18;
    floor.renderOrder = 1;
    scene.add(sky, floor);

    this.bars = this.copies(new BoxGeometry(0.86, 1, 0.3).translate(0, 0.5, 0), barMaterial(), BARS);

    const plinth = new Group();
    plinth.position.copy(HERO);
    const wood = this.keep(new MeshLambertMaterial({ color: "#5d3079" }));
    const edge = this.keep(new MeshLambertMaterial({ color: "#fff1de" }));
    const drum = new Mesh(this.keep(new CylinderGeometry(3.05, 3.25, PLINTH - 0.16, 48)), wood);
    drum.position.y = (PLINTH - 0.16) / 2;
    const top = new Mesh(this.keep(new CylinderGeometry(3.2, 3.2, 0.16, 48)), edge);
    top.position.y = PLINTH - 0.08;
    this.hero = new Hero((o) => this.stage.renderer.compile(o, camera, scene));
    this.hero.group.position.y = PLINTH;
    plinth.add(drum, top, this.hero.group);
    scene.add(plinth);
    this.bulbs = this.copies(new SphereGeometry(0.13, 10, 8), new MeshBasicMaterial(), BULBS);
    for (let i = 0; i < BULBS; i++) {
      const a = (i / (BULBS - 1)) * Math.PI;
      at.set(HERO.x + Math.cos(a) * 3.2, PLINTH * 0.45, HERO.z + Math.sin(a) * 3.2);
      this.bulbs.setMatrixAt(i, matrix.makeTranslation(at));
      this.bulbs.setColorAt(i, color.set(GROUND_2));
    }

    this.shadows = this.copies(
      new CircleGeometry(0.62, 24).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: "#12041b", transparent: true, opacity: 0.55, depthWrite: false }),
      this.dancers.all.length,
    );
    this.shadows.renderOrder = 3;
    scene.add(this.dancers.group);

    this.bits = this.copies(new BoxGeometry(0.16, 0.16, 0.04), new MeshLambertMaterial(), BITS);
    for (let i = 0; i < BITS; i++) {
      this.bits.setMatrixAt(i, GONE);
      this.bits.setColorAt(i, color.set("#ffffff"));
    }
    const ring = this.keep(new RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2));
    for (let i = 0; i < RINGS; i++) {
      const material = this.keep(new MeshBasicMaterial({ transparent: true, depthWrite: false }));
      const mesh = new Mesh(ring, material);
      mesh.renderOrder = 4;
      mesh.visible = false;
      this.rings.push({ mesh, material, age: 1, size: 1 });
      scene.add(mesh);
    }
    this.move(0);
    this.stage.renderer.compile(scene, camera);
  }

  /** The picked game changes the light and what stands on the turntable. */
  pick(game: string, tone: string, avatars: readonly string[]): void {
    this.wantedTone.set(tone);
    void this.hero.show(game, avatars);
  }

  seat(guests: readonly (Guest | null)[], avatars: readonly string[]): void {
    this.dancers.all.forEach((dancer, seat) => {
      const guest = guests[seat];
      this.pack.choose(seat, avatars[seat]!);
      if (dancer.set(guest != null, guest?.connected === false)) this.ring(seatX(seat), 0, 0, 2.6, guest?.color ?? "");
    });
  }

  /** Returns true when the jump hits the beat, which makes it a better one. */
  hop(seat: number, shade: string): boolean {
    const dancer = this.dancers.all[seat];
    if (!dancer?.awake) return false;
    const { rhythm } = this;
    const good = rhythm.energy > 0.1 && rhythm.off < 0.17;
    dancer.hop(good && !this.calm);
    if (good) {
      this.burst(seatX(seat), 1.2, 0.4, 14, shade);
      this.ring(seatX(seat), 0, 0, 3.4, shade);
    }
    return good;
  }

  /** Somebody pressed a key on the remote, or clicked: everybody jumps. */
  cheer(): void {
    for (const dancer of this.dancers.all) if (dancer.awake) dancer.hop(false);
    this.hero.cheer();
    this.burst(HERO.x, PLINTH + 1, HERO.z + 1, 30, null);
    this.ring(HERO.x, 0, HERO.z, 9, null);
  }

  draw(dt: number): void {
    this.move(dt);
    this.stage.draw(this.scene, this.camera, dt);
  }

  dispose(): void {
    this.hero.dispose();
    this.dancers.dispose();
    for (const thing of this.things) thing.dispose();
    this.stage.dispose();
  }

  private keep<T extends { dispose(): void }>(thing: T): T {
    this.things.push(thing);
    return thing;
  }

  private copies<G extends BufferGeometry, M extends Material>(
    geometry: G,
    material: M,
    count: number,
  ): InstancedMesh<G, M> {
    const mesh = this.keep(new InstancedMesh(this.keep(geometry), this.keep(material), count));
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return mesh;
  }

  private move(dt: number): void {
    const { rhythm, calm, tone } = this;
    const { beat } = rhythm;
    const energy = calm ? 0 : rhythm.energy;
    this.light = Math.min(1, this.light + dt * 0.9);
    tone.lerp(this.wantedTone, 1 - Math.exp(-dt * 4));
    const whole = Math.floor(beat);
    if (whole > this.lastBeat) {
      this.lastBeat = whole;
      if (whole % 2 === 0 && energy > 0.5) this.ring(HERO.x, 0, HERO.z, 5 + energy * 3, null);
    }
    for (const material of [this.floor, this.sky, this.bars.material]) {
      const u = material.uniforms as Record<string, { value: unknown }>;
      u.beat!.value = calm ? 0 : beat;
      u.energy!.value = energy;
      u.light!.value = this.light;
      (u.tone!.value as Color).copy(tone);
    }
    this.moveBars(dt, energy);
    for (let i = 0; i < BULBS; i++) {
      const on = (i + whole) % 2 === 0;
      color.set(on ? "#ffd27a" : "#7d4a5e");
      this.bulbs.setColorAt(i, color);
    }
    (this.bulbs.instanceColor as { needsUpdate: boolean }).needsUpdate = true;
    if (this.hero.update(dt, rhythm, calm)) {
      this.burst(HERO.x, PLINTH + 1.4, HERO.z + 1, 36, null);
      this.ring(HERO.x, 0, HERO.z, 9, null);
    }
    this.dancers.all.forEach((dancer, i) => {
      if (dancer.update(dt, rhythm, calm)) this.burst(dancer.group.position.x, 0.15, 0.3, 6, "#fff1de");
      const near = 1 / (1 + dancer.height * 0.5);
      matrix.makeScale(near, 1, near * 0.8).setPosition(dancer.group.position.x, 0.02, 0.05);
      this.shadows.setMatrixAt(i, matrix);
    });
    this.shadows.instanceMatrix.needsUpdate = true;
    this.moveBits(dt);
    for (const ring of this.rings) {
      if (!ring.mesh.visible) continue;
      ring.age += dt * 1.5;
      ring.mesh.visible = ring.age < 1;
      ring.mesh.scale.setScalar(ring.size * (1 - (1 - ring.age) ** 3) + 0.01);
      ring.material.opacity = 0.55 * (1 - ring.age);
    }
  }

  /** A skyline that shows what is heard, low notes in the middle. */
  private moveBars(dt: number, energy: number): void {
    const { heights, spectrum, bars, rhythm } = this;
    const heard = this.audio.place !== null && energy > 0;
    if (heard) this.audio.spectrum(spectrum);
    const ease = 1 - Math.exp(-dt * 14);
    const fall = 1 - Math.exp(-dt * 5);
    for (let i = 0; i < BARS; i++) {
      const from = Math.abs(i - (BARS - 1) / 2) / (BARS / 2);
      let want: number;
      if (heard) {
        const note = Math.floor(1 + from ** 1.6 * 90);
        want = ((spectrum[note] as number) / 255) ** 2 * (1 + from);
      } else want = 0.3 + 0.25 * Math.sin(i * 1.7 + rhythm.beat * Math.PI * 0.5) * Math.sin(i * 0.6 - rhythm.beat);
      const now = heights[i] as number;
      heights[i] = now + (want - now) * (want > now ? ease : fall);
      const a = ((i - (BARS - 1) / 2) / BARS) * 1.75;
      at.set(Math.sin(a) * 30, 0, 12 - Math.cos(a) * 30);
      size.set(1, 0.5 + (heights[i] as number) * 4.4, 1);
      bars.setMatrixAt(i, matrix.compose(at, turn.setFromAxisAngle(UP, -a), size));
    }
    bars.instanceMatrix.needsUpdate = true;
  }

  private moveBits(dt: number): void {
    const { bits, flying } = this;
    for (let i = 0; i < BITS; i++) {
      const b = flying[i] as Bit;
      if (b.left <= 0) continue;
      b.left -= dt;
      b.vy -= 9 * dt;
      b.vx *= 1 - dt * 1.2;
      b.vz *= 1 - dt * 1.2;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      if (b.left <= 0 || b.y < 0) {
        b.left = 0;
        bits.setMatrixAt(i, GONE);
        continue;
      }
      const s = Math.min(1, b.left * 2.5);
      turn.setFromAxisAngle(at.set(0.6, 0.64, 0.48), b.left * b.spin);
      bits.setMatrixAt(i, matrix.compose(at.set(b.x, b.y, b.z), turn, size.setScalar(s)));
    }
    bits.instanceMatrix.needsUpdate = true;
  }

  /** Without a colour, the bits have the colours of the picked game and of the wordmark. */
  private burst(x: number, y: number, z: number, count: number, shade: string | null): void {
    if (this.calm) return;
    for (let n = 0; n < count; n++) {
      const i = this.nextBit;
      this.nextBit = (i + 1) % BITS;
      const a = Math.random() * Math.PI * 2;
      const out = 1.5 + Math.random() * 3;
      const up = count < 10 ? 1.5 + Math.random() : 4 + Math.random() * 4;
      Object.assign(this.flying[i] as Bit, {
        x,
        y,
        z,
        vx: Math.cos(a) * out,
        vy: up,
        vz: Math.sin(a) * out * 0.6,
        spin: 6 + Math.random() * 10,
        left: 0.9 + Math.random() * 0.6,
      });
      if (shade !== null) color.set(shade);
      else if (n % 3 === 0) color.copy(this.wantedTone);
      else color.set(n % 3 === 1 ? "#fff1de" : "#ff6b3d");
      this.bits.setColorAt(i, color);
    }
    (this.bits.instanceColor as { needsUpdate: boolean }).needsUpdate = true;
  }

  private ring(x: number, y: number, z: number, wide: number, shade: string | null): void {
    if (this.calm) return;
    const ring = this.rings[this.nextRing] as Ring;
    this.nextRing = (this.nextRing + 1) % RINGS;
    ring.age = 0;
    ring.size = wide;
    ring.mesh.position.set(x, y + 0.03, z);
    ring.mesh.visible = true;
    if (shade === null) ring.material.color.copy(this.wantedTone);
    else ring.material.color.set(shade);
  }
}

const shared = () => ({
  beat: { value: 0 },
  energy: { value: 0 },
  light: { value: 0 },
  tone: { value: new Color() },
});

/** Bars of small lamps, dim behind the words and brighter beside the turntable. */
function barMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: shared(),
    vertexShader: `
      varying vec3 at;
      void main() {
        vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
        at = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform float light;
      uniform vec3 tone;
      varying vec3 at;
      void main() {
        float row = at.y / 0.46;
        float soft = fwidth(row);
        float gap = smoothstep(0.38 - soft, 0.38 + soft, abs(fract(row) - 0.5));
        float high = clamp(floor(row) * 0.46 / 6.0, 0.0, 1.0);
        vec3 dark = vec3(0.0232, 0.0048, 0.0423);
        vec3 c = vec3(0.11, 0.026, 0.2) + tone * (0.06 + 0.7 * high * high);
        float words = 1.0 - smoothstep(3.0, 7.0, at.x);
        c = mix(c, dark, 0.1 + 0.58 * words);
        gl_FragColor = vec4(mix(c, dark, gap) * (0.3 + 0.7 * light), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** Rays that turn slowly behind the turntable, one step wider on every strong beat. */
function skyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: shared(),
    vertexShader: `
      varying vec2 at;
      void main() {
        at = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float beat, energy, light;
      uniform vec3 tone;
      varying vec2 at;
      void main() {
        vec2 p = at - vec2(17.0, -7.0);
        float far = length(p);
        float turn = atan(p.y, p.x) * 18.0 / 6.2832 + beat * 0.06;
        float wave = abs(fract(turn) - 0.5) * 2.0;
        float soft = fwidth(turn) * 1.5 + 0.02;
        float ray = smoothstep(0.5 - soft, 0.5 + soft, wave);
        float pulse = exp(-3.0 * fract(beat)) * energy;
        vec3 dark = vec3(0.0232, 0.0048, 0.0423);
        vec3 pale = vec3(0.0395, 0.0086, 0.0704);
        float glow = exp(-far * 0.11) * (0.17 + 0.07 * pulse);
        vec3 c = mix(dark, pale, ray * (0.55 + 0.25 * pulse)) + tone * glow * (0.45 + 0.55 * ray);
        // The rays come up from behind the skyline.
        c = mix(dark, c, light * smoothstep(-1.5, 5.0, p.y));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** A dance floor of tiles. On every beat a soft wave runs out from the turntable. */
function floorMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: shared(),
    vertexShader: `
      varying vec2 at;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        at = world.xz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform float beat, energy, light;
      uniform vec3 tone;
      varying vec2 at;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec2 uv = at / 1.1 + vec2(0.0, 0.5);
        vec2 cell = floor(uv);
        vec2 edge = abs(fract(uv) - 0.5);
        vec2 soft = fwidth(uv);
        vec2 line = smoothstep(0.47 - soft, 0.47 + soft, edge);
        // Far away the lines are finer than a pixel.
        float gap = max(line.x, line.y) * clamp(1.0 - max(soft.x, soft.y) * 1.6, 0.0, 1.0);
        float far = length((cell + 0.5) * 1.1 - vec2(8.0, -6.0));
        float phase = fract(beat);
        float wave = exp(-pow((far - phase * 17.0) * 0.42, 2.0)) * (1.0 - phase);
        // Some tiles light up for one beat, others for the next. They fade in and out.
        float lucky = step(0.86, hash(cell + floor(beat) * 7.0)) * sin(phase * 3.1416);
        vec3 base = vec3(0.034, 0.0075, 0.062) * (0.8 + 0.5 * hash(cell));
        vec3 warm = mix(vec3(0.16, 0.05, 0.27), tone, 0.55);
        vec3 c = base + warm * (wave * 0.42 + lucky * 0.2) * energy + tone * 0.12 * exp(-far * 0.22);
        c = mix(c, vec3(0.012, 0.002, 0.022), gap);
        float haze = smoothstep(24.0, 44.0, 20.0 - at.y);
        c = mix(c, vec3(0.0232, 0.0048, 0.0423), haze);
        gl_FragColor = vec4(c * (0.3 + 0.7 * light), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
