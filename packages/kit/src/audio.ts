/**
 * Sound made in code. Small, ours, and slightly different every time. Only a recording comes from a file.
 *
 * Browsers keep sound off until someone presses a key or taps the TV page. Every call is safe
 * before that and simply makes no sound.
 */
export interface Tone {
  /** Hz. */
  freq: number;
  /** Slide to this frequency. */
  to?: number;
  wave?: OscillatorType;
  /** Seconds. */
  time: number;
  /** 0 to 1. */
  gain?: number;
  delay?: number;
  /** -1 left to 1 right. */
  pan?: number;
}

export interface Noise {
  time: number;
  /** Filter frequency in Hz at the start and at the end. */
  from: number;
  to?: number;
  sharpness?: number;
  gain?: number;
  delay?: number;
  pan?: number;
}

export interface MusicTrack {
  wave: OscillatorType | "noise";
  gain: number;
  /** Length of each note in steps. */
  hold?: number;
  /** One entry per step: a MIDI note, several notes, or null for a rest. The list repeats. */
  notes: (number | number[] | null)[];
  /** Plays only at or above this intensity, 0 to 1. */
  above?: number;
}

export interface Music {
  /** Steps per minute. Four steps make a beat. */
  tempo: number;
  tracks: MusicTrack[];
}

/** Music from a file. It repeats, and is loaded only once sound is on. */
export interface Recording {
  url: string;
  /** 0 to 1. */
  gain: number;
  /** Asked once, when the file is ready to play for the first time: the second to start at. */
  startAt?: () => number;
}

/** Which music is heard, and how far it is. */
export interface Place {
  music: Music | Recording;
  /** From the start of the music. A song counts on through its repeats, a recording starts again. */
  seconds: number;
}

export interface Hum {
  set(freq: number, gain: number): void;
  stop(): void;
}

const MAX_VOICES = 24;
/** Seconds in which a recording fades to a new volume, or away. */
const FADE = 0.6;
const midi = (note: number) => 440 * 2 ** ((note - 69) / 12);

export class Audio {
  private ctx: AudioContext | null = null;
  private effects!: GainNode;
  private musicBus!: GainNode;
  private analyser!: AnalyserNode;
  private master!: GainNode;
  private noiseBuffer!: AudioBuffer;
  private voices = 0;
  private song: Music | null = null;
  private nextStep = 0;
  private stepIndex = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private isMuted = false;
  private recording: Recording | null = null;
  private player: { element: HTMLAudioElement; level: GainNode } | null = null;
  private fading: ReturnType<typeof setTimeout> | undefined;
  /** 0 to 1. Raises the layers of the music. */
  intensity = 0;

  /** Optional performances share the same clock, visibility pause and master mute. */
  get musicOutput(): GainNode | undefined {
    return this.musicBus;
  }

  get running(): boolean {
    return this.ctx?.state === "running";
  }

  /** Null while no music is heard. Muted music goes on. */
  get place(): Place | null {
    const { ctx, song, recording, player } = this;
    if (ctx?.state !== "running") return null;
    // What is played now is heard a little later. Old browsers do not say how much.
    const late = ctx.outputLatency || ctx.baseLatency || 0;
    if (song) {
      const seconds = this.stepIndex * (60 / song.tempo) - (this.nextStep - ctx.currentTime) - late;
      return this.stepIndex > 0 && seconds >= 0 ? { music: song, seconds } : null;
    }
    if (!recording || !player || player.element.paused || player.element.seeking || player.element.readyState < 3)
      return null;
    return { music: recording, seconds: Math.max(0, player.element.currentTime - late) };
  }

  /** Fills in how loud the music is from its lowest to its highest notes, 0 to 255 each. */
  spectrum(into: Uint8Array<ArrayBuffer>): void {
    if (this.ctx) this.analyser.getByteFrequencyData(into);
  }

  /** Silences everything while nobody can see the page. */
  pause(on: boolean): void {
    void (on ? this.ctx?.suspend() : this.ctx?.resume());
  }

  /**
   * Call from a key press or tap. Without one it works only where the browser allows sound at once, as in the
   * Android TV app. The promise waits until sound is on.
   */
  async unlock(): Promise<void> {
    if (!this.ctx) this.build();
    await this.ctx?.resume();
    this.playRecording();
  }

  set muted(on: boolean) {
    this.isMuted = on;
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0 : 0.8, this.ctx.currentTime, 0.03);
  }

  get muted(): boolean {
    return this.isMuted;
  }

  tone({ freq, to, wave = "triangle", time, gain = 0.3, delay = 0, pan = 0 }: Tone): void {
    const ctx = this.ready();
    if (!ctx) return;
    const at = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, at);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, at + time);
    this.envelope(osc, at, time, gain, pan, this.effects);
  }

  noise({ time, from, to = from, sharpness = 1, gain = 0.3, delay = 0, pan = 0 }: Noise): void {
    const ctx = this.ready();
    if (!ctx) return;
    const at = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = sharpness;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + time);
    source.connect(filter);
    this.envelope(source, at, time, gain, pan, this.effects, filter);
  }

  /** A continuous sound, such as an engine. */
  hum(wave: OscillatorType): Hum {
    const ctx = this.ctx;
    if (!ctx) return { set() {}, stop() {} };
    const osc = ctx.createOscillator();
    osc.type = wave;
    const low = ctx.createBiquadFilter();
    low.frequency.value = 900;
    const level = ctx.createGain();
    level.gain.value = 0;
    osc.connect(low).connect(level).connect(this.effects);
    osc.start();
    return {
      set(freq, gain) {
        osc.frequency.setTargetAtTime(freq, ctx.currentTime, 0.05);
        level.gain.setTargetAtTime(gain, ctx.currentTime, 0.08);
      },
      stop() {
        level.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
        osc.stop(ctx.currentTime + 0.3);
      },
    };
  }

  /** Starts a looping song, or stops the music with null. A recording that is playing already goes on. */
  play(music: Music | Recording | null): void {
    const song = music && "tracks" in music ? music : null;
    this.recording = music && "url" in music ? music : null;
    this.playRecording();
    this.song = song;
    this.stepIndex = 0;
    this.nextStep = 0;
    clearInterval(this.timer);
    this.timer = song ? setInterval(() => this.schedule(), 50) : undefined;
  }

  /** A file is streamed and not decoded as a whole: two minutes would take 48 MB of a TV's memory. */
  private playRecording(): void {
    const { ctx, recording } = this;
    if (!ctx) return;
    if (!recording) {
      if (!this.player || this.player.element.paused || this.fading !== undefined) return;
      const { element, level } = this.player;
      level.gain.setTargetAtTime(0, ctx.currentTime, FADE / 4);
      this.fading = setTimeout(() => {
        this.fading = undefined;
        element.pause();
        element.currentTime = 0;
      }, FADE * 1000);
      return;
    }
    if (ctx.state !== "running") {
      this.player?.element.pause();
      return;
    }
    clearTimeout(this.fading);
    this.fading = undefined;
    if (!this.player) {
      const element = new window.Audio();
      element.loop = true;
      const level = ctx.createGain();
      level.gain.value = 0;
      ctx.createMediaElementSource(element).connect(level).connect(this.musicBus);
      this.player = { element, level };
    }
    const { element, level } = this.player;
    const url = new URL(recording.url, location.href).href;
    if (element.src !== url) {
      element.src = url;
      const { startAt } = recording;
      if (startAt) element.addEventListener("canplay", () => (element.currentTime = startAt()), { once: true });
    }
    level.gain.setTargetAtTime(recording.gain, ctx.currentTime, FADE / 4);
    // Refused or missing, the evening goes on without music.
    if (element.paused) element.play().catch(() => {});
  }

  private build(): void {
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    ctx.onstatechange = () => this.playRecording();
    this.master = ctx.createGain();
    this.master.gain.value = this.isMuted ? 0 : 0.8;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.ratio.value = 8;
    this.master.connect(limiter).connect(ctx.destination);
    this.effects = ctx.createGain();
    this.effects.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.5;
    this.musicBus.connect(this.master);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.musicBus.connect(this.analyser);
    this.noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  private ready(): AudioContext | null {
    return this.ctx?.state === "running" && !this.isMuted && this.voices < MAX_VOICES ? this.ctx : null;
  }

  private envelope(
    source: OscillatorNode | AudioBufferSourceNode,
    at: number,
    time: number,
    gain: number,
    pan: number,
    out: AudioNode,
    from: AudioNode = source,
  ): void {
    const ctx = this.ctx as AudioContext;
    const level = ctx.createGain();
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0002), at + 0.006);
    level.gain.exponentialRampToValueAtTime(0.0001, at + time);
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    from.connect(level).connect(panner).connect(out);
    this.voices++;
    source.onended = () => {
      this.voices--;
      panner.disconnect();
    };
    source.start(at);
    source.stop(at + time + 0.02);
  }

  private schedule(): void {
    const ctx = this.ctx;
    const song = this.song;
    if (!ctx || !song || ctx.state !== "running") return;
    const length = 60 / song.tempo;
    // After a pause, continue from now and do not catch up.
    if (this.nextStep < ctx.currentTime) this.nextStep = ctx.currentTime + 0.05;
    while (this.nextStep < ctx.currentTime + 0.2) {
      for (const track of song.tracks) {
        if ((track.above ?? 0) > this.intensity) continue;
        const entry = track.notes[this.stepIndex % track.notes.length];
        if (entry === null || entry === undefined) continue;
        for (const note of Array.isArray(entry) ? entry : [entry]) this.note(track, note, this.nextStep, length);
      }
      this.stepIndex++;
      this.nextStep += length;
    }
  }

  private note(track: MusicTrack, note: number, at: number, step: number): void {
    const ctx = this.ctx as AudioContext;
    const time = step * (track.hold ?? 1);
    if (track.wave === "noise") {
      const source = ctx.createBufferSource();
      source.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.value = midi(note);
      source.connect(filter);
      this.envelope(source, at, time, track.gain, 0, this.musicBus, filter);
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = track.wave;
    osc.frequency.value = midi(note);
    this.envelope(osc, at, time, track.gain, 0, this.musicBus);
  }
}
