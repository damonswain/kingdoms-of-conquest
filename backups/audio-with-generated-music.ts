// Audio: generated medieval music, environmental ambience and sound effects.
//
// Nothing is downloaded: every sound is synthesised with the Web Audio API, so the game
// stays playable offline. The music is composed on the fly from modal scales (Dorian,
// Mixolydian, Aeolian) for plucked strings (Karplus-Strong lute and harp), a breathy
// flute, soft bowed drones and hand drums. Four moods — peaceful, exploration, warfare
// and a short victory piece — crossfade into each other; skirmishes do not change the music.
import type { Game } from '../core/game';
import { W, H } from '../core/types';
import { T_WATER, T_SHALLOW } from '../maps/terrain';
import { UNITS } from '../config/units';
import { TILE } from '../rendering/renderer';
import type { App, UISettings } from './app';

type Mood = 'peaceful' | 'exploration' | 'warfare' | 'victory';
interface Ev { beat: number; run: (t: number, out: AudioNode) => void }
interface Piece { mood: Mood; tempo: number; events: Ev[]; next: number; start: number; length: number; deck: GainNode; done: boolean }

const SCALES: Record<string, number[]> = { dorian: [0, 2, 3, 5, 7, 9, 10], aeolian: [0, 2, 3, 5, 7, 8, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10], ionian: [0, 2, 4, 5, 7, 9, 11] };
const PROGS: Record<string, number[][]> = {
  dorian: [[0, 6, 0, 3], [0, 3, 6, 0], [0, 2, 6, 0], [0, 6, 3, 0]],
  aeolian: [[0, 5, 2, 6], [0, 6, 5, 6], [0, 3, 6, 0], [0, 5, 6, 0]],
  mixolydian: [[0, 6, 3, 0], [0, 3, 6, 0], [0, 4, 6, 0], [0, 6, 0, 3]],
  ionian: [[0, 3, 4, 0], [0, 5, 3, 4], [0, 4, 5, 3]],
};
const rnd = Math.random;
const pick = <T>(a: T[]): T => a[(rnd() * a.length) | 0];
const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export class AudioEngine {
  private ac: AudioContext | null = null;
  private master!: GainNode; private musicBus!: GainNode; private ambBus!: GainNode; private sfxBus!: GainNode; private uiBus!: GainNode;
  private reverb!: ConvolverNode; private noise!: AudioBuffer;
  private plucks = new Map<string, AudioBuffer>();
  private cfg: UISettings | null = null;
  private last = new Map<string, number>();
  private voices = 0;
  // music
  private piece: Piece | null = null;
  private mood: Mood = 'peaceful';
  private moodSince = 0;
  private gapUntil = 0;
  private heat = 0; // recent bloodshed
  private exploreRate = 0;
  private lastExplored = -1;
  private quietSince = 0;
  private timer = 0;
  private inGame = false;
  private alive: boolean[] = [];
  // ambience
  private wind: { g: GainNode; f: BiquadFilterNode } | null = null;
  private leaves: GainNode | null = null;
  private water: GainNode | null = null;
  private view = { trees: 0, water: 0, farms: 0, village: 0, smith: 0, bell: 0 };
  private viewAt = 0; private birdAt = 0; private farmAt = 0; private villageAt = 0; private workAt = 0; private bellAt = 0;

  configure(u: UISettings) {
    this.cfg = u;
    if (!this.ac) return;
    const t = this.ac.currentTime, m = u.muted ? 0 : 1;
    this.master.gain.setTargetAtTime(u.master * m, t, 0.05);
    this.musicBus.gain.setTargetAtTime(u.music * 2.2, t, 0.1);
    this.ambBus.gain.setTargetAtTime(u.ambient * 0.8, t, 0.1);
    this.sfxBus.gain.setTargetAtTime(u.combat, t, 0.05);
    this.uiBus.gain.setTargetAtTime(u.uiVol * 0.8, t, 0.05);
  }

  /** Browsers only allow sound after a click or key press; call this from one. */
  unlock() {
    if (this.ac) { if (this.ac.state === 'suspended') void this.ac.resume(); return; }
    try { this.ac = new AudioContext(); } catch { return; }
    const ac = this.ac;
    this.master = ac.createGain(); this.master.connect(ac.destination);
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3; comp.connect(this.master);
    this.musicBus = ac.createGain(); this.ambBus = ac.createGain(); this.sfxBus = ac.createGain(); this.uiBus = ac.createGain();
    for (const b of [this.musicBus, this.ambBus, this.sfxBus, this.uiBus]) b.connect(comp);
    // a small hall: decaying filtered noise as the impulse response
    const len = Math.floor(ac.sampleRate * 2.2), ir = ac.createBuffer(2, len, ac.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let lp = 0; for (let i = 0; i < len; i++) { const e = Math.pow(1 - i / len, 2.6); lp = lp * 0.72 + (rnd() * 2 - 1) * 0.28; d[i] = lp * e; } }
    this.reverb = ac.createConvolver(); this.reverb.buffer = ir;
    const wet = ac.createGain(); wet.gain.value = 0.5; this.reverb.connect(wet); wet.connect(this.musicBus);
    const nb = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = rnd() * 2 - 1;
    this.noise = nb;
    this.startAmbience();
    if (this.cfg) this.configure(this.cfg);
    document.addEventListener('visibilitychange', () => { if (!this.ac) return; if (document.hidden) void this.ac.suspend(); else void this.ac.resume(); });
    this.timer = window.setInterval(() => this.schedule(), 110);
  }

  startGame() { this.inGame = true; this.heat = 0; this.exploreRate = 0; this.lastExplored = -1; this.alive = []; this.setMood('peaceful', true); }
  stopGame() { this.inGame = false; this.setMood('peaceful', true); }

  // ==================================================================== instruments
  private env(g: AudioParam, t: number, peak: number, a: number, hold: number, r: number) {
    g.setValueAtTime(0.0001, t); g.linearRampToValueAtTime(peak, t + a); g.setValueAtTime(peak, t + a + hold); g.exponentialRampToValueAtTime(0.0001, t + a + hold + r);
  }
  /** Plucked string (Karplus-Strong), rendered once per pitch and reused. */
  private pluck(out: AudioNode, midi: number, t: number, gain: number, kind: 'lute' | 'harp', send = 0.25) {
    const ac = this.ac!;
    const key = kind + midi;
    let buf = this.plucks.get(key);
    if (!buf) {
      const sr = ac.sampleRate, n = Math.max(2, Math.round(sr / mtof(midi))), len = Math.floor(sr * (kind === 'harp' ? 2.8 : 1.7));
      buf = ac.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      let prev = 0;
      for (let i = 0; i < n; i++) { const v = rnd() * 2 - 1; prev = kind === 'harp' ? prev * 0.6 + v * 0.4 : prev * 0.15 + v * 0.85; d[i] = prev; }
      const damp = kind === 'harp' ? 0.9988 : 0.9966;
      for (let i = n + 1; i < len; i++) d[i] = damp * 0.5 * (d[i - n] + d[i - n - 1]);
      const fade = Math.floor(sr * 0.12);
      for (let i = 0; i < fade; i++) d[len - 1 - i] *= i / fade;
      this.plucks.set(key, buf);
      if (this.plucks.size > 90) this.plucks.delete(this.plucks.keys().next().value as string);
    }
    const src = ac.createBufferSource(); src.buffer = buf;
    const g = ac.createGain(); g.gain.value = gain;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = kind === 'harp' ? 3200 : 4600;
    src.connect(lp).connect(g); g.connect(out);
    if (send > 0) { const s = ac.createGain(); s.gain.value = send; g.connect(s); s.connect(this.reverb); }
    src.start(t);
  }
  /** Breathy wooden flute / recorder. */
  private flute(out: AudioNode, midi: number, t: number, dur: number, gain: number) {
    const ac = this.ac!, f = mtof(midi);
    const g = ac.createGain();
    this.env(g.gain, t, gain, 0.06, Math.max(0.02, dur - 0.14), 0.16);
    const o1 = ac.createOscillator(); o1.type = 'sine'; o1.frequency.value = f;
    const o2 = ac.createOscillator(); o2.type = 'triangle'; o2.frequency.value = f * 2;
    const g2 = ac.createGain(); g2.gain.value = 0.16;
    const vib = ac.createOscillator(); vib.frequency.value = 4.8 + rnd();
    const vg = ac.createGain(); vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(f * 0.006, t + Math.min(0.5, dur * 0.6));
    vib.connect(vg); vg.connect(o1.frequency); vg.connect(o2.frequency);
    o1.connect(g); o2.connect(g2).connect(g);
    // breath
    const n = ac.createBufferSource(); n.buffer = this.noise; n.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f * 2.2; bp.Q.value = 1.2;
    const ng = ac.createGain(); ng.gain.value = 0.07;
    n.connect(bp).connect(ng).connect(g);
    g.connect(out); const s = ac.createGain(); s.gain.value = 0.4; g.connect(s); s.connect(this.reverb);
    const end = t + dur + 0.3;
    for (const o of [o1, o2, vib]) { o.start(t); o.stop(end); }
    n.start(t, rnd() * 2); n.stop(end);
  }
  /** Reedy shawm for the battle pieces. */
  private shawm(out: AudioNode, midi: number, t: number, dur: number, gain: number) {
    const ac = this.ac!;
    const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(midi);
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500; lp.Q.value = 2.5;
    const g = ac.createGain(); this.env(g.gain, t, gain, 0.04, Math.max(0.02, dur - 0.1), 0.12);
    o.connect(lp).connect(g); g.connect(out); const s = ac.createGain(); s.gain.value = 0.3; g.connect(s); s.connect(this.reverb);
    o.start(t); o.stop(t + dur + 0.25);
  }
  /** Soft bowed drone (vielle / hurdy-gurdy like). */
  private drone(out: AudioNode, midi: number, t: number, dur: number, gain: number) {
    const ac = this.ac!;
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 620; lp.Q.value = 0.7;
    const g = ac.createGain(); this.env(g.gain, t, gain, Math.min(1.4, dur * 0.3), Math.max(0.05, dur * 0.5), Math.max(0.3, dur * 0.25));
    for (const det of [-5, 4]) { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(midi); o.detune.value = det; o.connect(lp); o.start(t); o.stop(t + dur * 1.1 + 1); }
    lp.connect(g); g.connect(out); const s = ac.createGain(); s.gain.value = 0.5; g.connect(s); s.connect(this.reverb);
  }
  /** Hand drums: frame-drum thump, rim tap, tambourine. */
  private drum(out: AudioNode, t: number, kind: 'thump' | 'tap' | 'jingle', gain: number) {
    const ac = this.ac!;
    if (kind === 'thump') {
      const o = ac.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(52, t + 0.16);
      const g = ac.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.4);
    }
    const n = ac.createBufferSource(); n.buffer = this.noise;
    const f = ac.createBiquadFilter(); f.type = kind === 'jingle' ? 'highpass' : 'bandpass'; f.frequency.value = kind === 'jingle' ? 6200 : kind === 'tap' ? 1100 : 260; f.Q.value = 0.9;
    const g = ac.createGain(); const d = kind === 'jingle' ? 0.09 : kind === 'tap' ? 0.05 : 0.07;
    g.gain.setValueAtTime(gain * (kind === 'thump' ? 0.5 : kind === 'jingle' ? 0.35 : 0.6), t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    n.connect(f).connect(g).connect(out); n.start(t, rnd() * 2, d + 0.05);
  }

  // ==================================================================== composition
  private compose(mood: Mood): Piece {
    const ac = this.ac!;
    const modeName = mood === 'victory' ? 'ionian' : mood === 'warfare' ? pick(['aeolian', 'dorian']) : mood === 'exploration' ? pick(['dorian', 'mixolydian']) : pick(['mixolydian', 'dorian', 'ionian', 'aeolian']);
    const scale = SCALES[modeName];
    const tonic = mood === 'warfare' ? pick([45, 47, 50]) : pick([48, 50, 52, 55, 57]);
    const bpb = mood === 'exploration' ? 6 : mood === 'peaceful' ? pick([3, 4]) : 4; // exploration is in a lilting six
    const tempo = mood === 'peaceful' ? 62 + rnd() * 14 : mood === 'exploration' ? 150 + rnd() * 24 : mood === 'warfare' ? 100 + rnd() * 12 : 104;
    const deg = (d: number, oct = 0) => tonic + 12 * (oct + Math.floor(d / 7)) + scale[((d % 7) + 7) % 7];
    const ev: Ev[] = [];
    const add = (beat: number, run: Ev['run']) => ev.push({ beat, run });
    const progA = pick(PROGS[modeName]), progB = pick(PROGS[modeName].filter((p) => p !== progA));
    // ---- melody: mostly stepwise, chord notes on the strong beats, phrases that breathe ----
    const rhythms = bpb === 3 ? [[1, 1, 1], [2, 1], [1, 2], [3], [1.5, 0.5, 1]] : bpb === 6 ? [[2, 1, 2, 1], [3, 3], [1, 1, 1, 3], [2, 1, 3], [3, 1, 1, 1], [1, 1, 1, 1, 1, 1]] : [[1, 1, 2], [2, 1, 1], [1.5, 0.5, 1, 1], [2, 2], [3, 1], [1, 1, 1, 1], [4]];
    const melody = (prog: number[], bars: number, reg: number, close: boolean) => {
      const out: { b: number; d: number; len: number }[] = [];
      let cur = reg + pick([0, 2, 4]);
      for (let bar = 0; bar < bars; bar++) {
        const root = prog[bar % prog.length];
        const last = bar === bars - 1, half = bar === bars / 2 - 1;
        const pat = last || half ? [bpb] : pick(rhythms);
        let b = 0;
        pat.forEach((len, i) => {
          if (i === 0) { const tones = [root, root + 2, root + 4].map((x) => { let v = x; while (v < cur - 3) v += 7; while (v > cur + 3) v -= 7; return v; }); cur = tones.reduce((a, c) => (Math.abs(c - cur) < Math.abs(a - cur) ? c : a)); }
          else { const r = rnd(); cur += r < 0.42 ? 1 : r < 0.84 ? -1 : r < 0.92 ? 2 : -2; }
          cur = Math.max(reg - 2, Math.min(reg + 8, cur));
          if (last && close) cur = reg + (rnd() < 0.7 ? 0 : 7);
          else if (half) cur = reg + pick([4, 1, 2]);
          if (!(pat.length > 2 && i > 0 && rnd() < 0.12)) out.push({ b: bar * bpb + b, d: cur, len });
          b += len;
        });
      }
      return out;
    };
    const A = melody(progA, 8, 7, false), A2 = melody(progA, 8, 7, true), B = melody(progB, 8, 9, false);
    // keep the tune recognisable: A' repeats A except for its last two bars
    const Arep = [...A.filter((n) => n.b < 6 * bpb), ...A2.filter((n) => n.b >= 6 * bpb)];
    const sections: { prog: number[]; mel: typeof A | null; lead: 'flute' | 'lute' | 'shawm' | 'none' }[] =
      mood === 'victory' ? [{ prog: progA, mel: A2.filter((n) => n.b < 4 * bpb), lead: 'flute' }]
        : mood === 'warfare' ? [{ prog: progA, mel: null, lead: 'none' }, { prog: progA, mel: A, lead: 'shawm' }, { prog: progB, mel: B, lead: 'shawm' }, { prog: progA, mel: Arep, lead: 'shawm' }]
          : [{ prog: progA, mel: null, lead: 'none' }, { prog: progA, mel: A, lead: 'flute' }, { prog: progA, mel: Arep, lead: rnd() < 0.5 ? 'lute' : 'flute' }, { prog: progB, mel: B, lead: 'flute' }, { prog: progA, mel: Arep, lead: 'flute' }];
    let beat = 0;
    sections.forEach((sec, si) => {
      const bars = sec.mel ? (mood === 'victory' ? 4 : 8) : mood === 'warfare' ? 4 : 2;
      for (let bar = 0; bar < bars; bar++) {
        const root = sec.prog[bar % sec.prog.length], b0 = beat + bar * bpb;
        const chord = [deg(root, -1), deg(root + 4, -1), deg(root, 0), deg(root + 2, 0), deg(root + 4, 0)];
        if (mood === 'peaceful') {
          // harp arpeggio over a lute bass, with a quiet drone underneath
          const pat = bpb === 3 ? [0, 2, 3, 4, 3, 2] : [0, 2, 3, 4, 2, 3, 4, 3];
          pat.forEach((c, i) => add(b0 + i * 0.5, (t, o) => this.pluck(o, chord[c], t, 0.16 + (i === 0 ? 0.07 : 0), 'harp')));
          add(b0, (t, o) => this.pluck(o, chord[0], t, 0.2, 'lute', 0.15));
          if (bar % 2 === 0) add(b0, (t, o) => this.drone(o, deg(0, -1), t, (bpb * 2 * 60) / tempo, 0.035));
        } else if (mood === 'exploration') {
          // a lilting dance: strummed lute, tabor and the odd jingle
          for (const [off, vel] of [[0, 0.22], [3, 0.17]] as [number, number][]) [0, 2, 3, 4].forEach((c, i) => add(b0 + off + i * 0.035, (t, o) => this.pluck(o, chord[c], t, vel, 'lute')));
          for (const off of [2, 5]) add(b0 + off, (t, o) => this.pluck(o, chord[pick([2, 3, 4])], t, 0.12, 'lute'));
          add(b0, (t, o) => this.drum(o, t, 'thump', 0.2)); add(b0 + 3, (t, o) => this.drum(o, t, 'tap', 0.12)); add(b0 + 5, (t, o) => this.drum(o, t, 'tap', 0.07));
          if (si > 1 && bar % 2 === 1) add(b0 + 3, (t, o) => this.drum(o, t, 'jingle', 0.1));
          if (bar % 4 === 0) add(b0, (t, o) => this.drone(o, deg(0, -1), t, (bpb * 4 * 60) / tempo, 0.03));
        } else if (mood === 'warfare') {
          // steady drums, a low string ostinato and tremolo lute
          for (let i = 0; i < 8; i++) add(b0 + i * 0.5, (t, o) => this.pluck(o, i % 2 ? chord[1] : chord[0], t, 0.2, 'lute', 0.1));
          add(b0, (t, o) => this.drum(o, t, 'thump', 0.34)); add(b0 + 2, (t, o) => this.drum(o, t, 'thump', 0.26)); add(b0 + 1.5, (t, o) => this.drum(o, t, 'tap', 0.14)); add(b0 + 3, (t, o) => this.drum(o, t, 'tap', 0.16)); add(b0 + 3.5, (t, o) => this.drum(o, t, 'tap', 0.1));
          add(b0, (t, o) => this.drone(o, deg(root, -2), t, (bpb * 60) / tempo, 0.07));
          if (si > 0) [2, 3, 4].forEach((c, i) => add(b0 + 2 + i * 0.03, (t, o) => this.pluck(o, chord[c], t, 0.15, 'lute')));
        } else {
          // a short bright flourish
          [0, 2, 3, 4].forEach((c, i) => { add(b0 + i * 0.04, (t, o) => this.pluck(o, chord[c], t, 0.24, 'lute')); add(b0 + 2 + i * 0.04, (t, o) => this.pluck(o, chord[c], t, 0.2, 'lute')); });
          [0, 2, 3, 4, 3, 4].forEach((c, i) => add(b0 + 0.5 + i * 0.5, (t, o) => this.pluck(o, chord[c] + 12, t, 0.13, 'harp')));
          add(b0, (t, o) => this.drum(o, t, 'thump', 0.3)); add(b0 + 2, (t, o) => this.drum(o, t, 'tap', 0.16)); add(b0 + 3, (t, o) => this.drum(o, t, 'jingle', 0.14));
        }
      }
      if (sec.mel) for (const n of sec.mel) {
        const dur = (n.len * 60) / tempo;
        if (sec.lead === 'flute') add(beat + n.b, (t, o) => this.flute(o, deg(n.d, 1), t, dur * 0.92, mood === 'victory' ? 0.15 : 0.11));
        else if (sec.lead === 'shawm') add(beat + n.b, (t, o) => this.shawm(o, deg(n.d, 0), t, dur * 0.9, 0.07));
        else add(beat + n.b, (t, o) => this.pluck(o, deg(n.d, 0), t, 0.26, 'lute', 0.3));
      }
      beat += bars * bpb;
    });
    // let the last chord ring
    [0, 2, 4].forEach((c, i) => add(beat + i * 0.06, (t, o) => this.pluck(o, deg(c, 0), t, 0.2, mood === 'peaceful' ? 'harp' : 'lute', 0.4)));
    add(beat, (t, o) => this.pluck(o, deg(0, -1), t, 0.22, 'lute', 0.4));
    ev.sort((a, b) => a.beat - b.beat);
    const deck = ac.createGain(); deck.gain.value = 0.0001; deck.connect(this.musicBus);
    return { mood, tempo, events: ev, next: 0, start: ac.currentTime + 0.25, length: ((beat + bpb * 2) * 60) / tempo, deck, done: false };
  }

  private setMood(m: Mood, force = false) {
    if (m === this.mood && !force) return;
    this.mood = m;
    this.moodSince = performance.now() / 1000;
    if (!this.ac) return;
    // fade the current piece out; the scheduler brings the new mood in
    if (this.piece) { const p = this.piece; p.done = true; p.deck.gain.cancelScheduledValues(this.ac.currentTime); p.deck.gain.setTargetAtTime(0.0001, this.ac.currentTime, m === 'victory' ? 0.5 : 1.3); setTimeout(() => p.deck.disconnect(), 9000); this.piece = null; }
    this.gapUntil = this.ac.currentTime + (m === 'victory' ? 0.6 : 2.2);
  }

  private schedule() {
    const ac = this.ac;
    if (!ac || ac.state !== 'running' || !this.cfg || this.cfg.muted || this.cfg.music <= 0) return;
    const now = ac.currentTime;
    if (!this.piece) {
      if (now < this.gapUntil) return;
      this.piece = this.compose(this.mood);
      this.piece.deck.gain.setTargetAtTime(1, now, 0.9);
    }
    const p = this.piece, spb = 60 / p.tempo;
    // the music was held back (muted, or the tab was asleep): start afresh rather than play the backlog at once
    if (p.next < p.events.length && p.start + p.events[p.next].beat * spb < now - 1.2) { p.deck.disconnect(); this.piece = null; this.gapUntil = now + 0.5; return; }
    while (p.next < p.events.length && p.start + p.events[p.next].beat * spb < now + 0.5) {
      const e = p.events[p.next++];
      e.run(Math.max(now + 0.01, p.start + e.beat * spb), p.deck);
    }
    if (now > p.start + p.length) {
      // the piece is over: a breath of silence, then a new one (victory hands back to peaceful)
      this.piece = null;
      setTimeout(() => p.deck.disconnect(), 6000);
      if (this.mood === 'victory') { this.mood = 'peaceful'; this.gapUntil = now + 2; } else this.gapUntil = now + 5 + rnd() * 9;
    }
  }

  /** Something violent happened (deaths count more than scuffles). */
  battle(w: number) { this.heat += w; }
  stinger(name: 'victory' | 'defeat') {
    if (!this.ac) return;
    if (name === 'victory') this.setMood('victory', true);
    else { const t = this.ac.currentTime; for (const [m, d] of [[57, 0], [53, 0.5], [50, 1.1]] as [number, number][]) this.drone(this.musicBus, m - 12, t + d, 1.8, 0.12); }
  }

  // ==================================================================== ambience
  private startAmbience() {
    const ac = this.ac!;
    const loop = (off: number) => { const s = ac.createBufferSource(); s.buffer = this.noise; s.loop = true; s.start(0, off); return s; };
    // wind through the trees: band-passed noise that swells and fades
    const wf = ac.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 420; wf.Q.value = 0.6;
    const wg = ac.createGain(); wg.gain.value = 0;
    loop(0).connect(wf).connect(wg).connect(this.ambBus);
    this.wind = { g: wg, f: wf };
    const lf = ac.createBiquadFilter(); lf.type = 'highpass'; lf.frequency.value = 3200;
    this.leaves = ac.createGain(); this.leaves.gain.value = 0;
    loop(1).connect(lf).connect(this.leaves).connect(this.ambBus);
    // running water
    const rf = ac.createBiquadFilter(); rf.type = 'bandpass'; rf.frequency.value = 1300; rf.Q.value = 0.5;
    this.water = ac.createGain(); this.water.gain.value = 0;
    loop(2).connect(rf).connect(this.water).connect(this.ambBus);
  }
  private chirp(pan: number) {
    const ac = this.ac!, t = ac.currentTime + 0.02;
    const out = ac.createStereoPanner(); out.pan.value = pan; out.connect(this.ambBus);
    const tone = (f0: number, f1: number, at: number, d: number, v: number, type: OscillatorType = 'sine') => { const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t + at); o.frequency.exponentialRampToValueAtTime(f1, t + at + d); const g = ac.createGain(); this.env(g.gain, t + at, v, 0.008, d * 0.5, d * 0.5); o.connect(g).connect(out); o.start(t + at); o.stop(t + at + d + 0.1); };
    const kind = rnd();
    if (kind < 0.42) { const n = 2 + ((rnd() * 4) | 0), f = 2800 + rnd() * 1600; for (let i = 0; i < n; i++) tone(f, f * (1.15 + rnd() * 0.25), i * 0.11, 0.06, 0.05); }
    else if (kind < 0.7) { const f = 2200 + rnd() * 900; for (let i = 0; i < 7; i++) tone(f * (1 + (i % 2) * 0.18), f * (1 + ((i + 1) % 2) * 0.18), i * 0.055, 0.05, 0.04); }
    else if (kind < 0.9) { const f = 3600 + rnd() * 1200; tone(f, f * 0.7, 0, 0.16, 0.045); tone(f * 0.8, f * 1.1, 0.22, 0.1, 0.04); }
    else { tone(660, 650, 0, 0.22, 0.05, 'triangle'); tone(520, 515, 0.3, 0.3, 0.05, 'triangle'); } // a cuckoo, now and then
    setTimeout(() => out.disconnect(), 1500);
  }
  private farmSound(pan: number) {
    const ac = this.ac!, t = ac.currentTime + 0.02;
    const out = ac.createStereoPanner(); out.pan.value = pan; out.connect(this.ambBus);
    if (rnd() < 0.6) {
      // hens
      const n = 3 + ((rnd() * 4) | 0);
      for (let i = 0; i < n; i++) { const o = ac.createOscillator(); o.type = 'square'; const f = 620 + rnd() * 260; o.frequency.setValueAtTime(f, t + i * 0.13); o.frequency.exponentialRampToValueAtTime(f * 0.7, t + i * 0.13 + 0.06); const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 2; const g = ac.createGain(); this.env(g.gain, t + i * 0.13, 0.035, 0.005, 0.02, 0.05); o.connect(bp).connect(g).connect(out); o.start(t + i * 0.13); o.stop(t + i * 0.13 + 0.12); }
    } else {
      // a sheep
      const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(300, t); o.frequency.linearRampToValueAtTime(270, t + 0.6);
      const trem = ac.createOscillator(); trem.frequency.value = 9; const tg = ac.createGain(); tg.gain.value = 0.02;
      const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 3;
      const g = ac.createGain(); this.env(g.gain, t, 0.035, 0.05, 0.35, 0.25);
      trem.connect(tg).connect(g.gain); o.connect(bp).connect(g).connect(out);
      o.start(t); o.stop(t + 0.8); trem.start(t); trem.stop(t + 0.8);
    }
    setTimeout(() => out.disconnect(), 1800);
  }
  private bell() {
    const ac = this.ac!, t = ac.currentTime + 0.02;
    for (let k = 0; k < 2; k++) for (const [m, v] of [[1, 0.05], [2.01, 0.03], [2.76, 0.02], [5.4, 0.01]] as [number, number][]) { const o = ac.createOscillator(); o.frequency.value = 392 * m; const g = ac.createGain(); g.gain.setValueAtTime(v, t + k * 1.3); g.gain.exponentialRampToValueAtTime(0.0001, t + k * 1.3 + 2.4); o.connect(g).connect(this.ambBus); o.start(t + k * 1.3); o.stop(t + k * 1.3 + 2.6); }
  }

  // ==================================================================== effects
  private limited(name: string, gap: number): boolean {
    const now = performance.now();
    if (now - (this.last.get(name) ?? 0) < gap || this.voices >= 14) return false;
    this.last.set(name, now);
    this.voices++;
    setTimeout(() => { this.voices--; }, 260);
    return true;
  }
  private tone(out: AudioNode, t: number, f0: number, f1: number, d: number, v: number, type: OscillatorType = 'sine') {
    const ac = this.ac!;
    const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + d);
    const g = ac.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(out); o.start(t); o.stop(t + d + 0.05);
  }
  private burst(out: AudioNode, t: number, d: number, v: number, freq: number, q = 1, type: BiquadFilterType = 'bandpass', slide = 0) {
    const ac = this.ac!;
    const n = ac.createBufferSource(); n.buffer = this.noise;
    const f = ac.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); if (slide) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + d); f.Q.value = q;
    const g = ac.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    n.connect(f).connect(g).connect(out); n.start(t, rnd() * 2, d + 0.05);
  }

  /** A sound in the world. dist 0 (on screen) .. 1 (far away); pan -1 left .. 1 right. */
  world(name: string, dist = 0, pan = 0) {
    const ac = this.ac;
    if (!ac || ac.state !== 'running' || dist >= 1 || !this.cfg || this.cfg.muted) return;
    const gaps: Record<string, number> = { hit: 55, bow: 60, chop: 110, mine: 120, hammer: 120, hoof: 90, farm: 400, death: 90, siege: 200, crash: 160 };
    if (!this.limited(name, gaps[name] ?? 120)) return;
    const v = (1 - dist) * (1 - dist), t = ac.currentTime + 0.005;
    const out = ac.createStereoPanner(); out.pan.value = pan * 0.7; out.connect(this.sfxBus);
    setTimeout(() => out.disconnect(), 2600);
    const j = 0.9 + rnd() * 0.2;
    switch (name) {
      case 'hit': // steel on steel: bright inharmonic ring and a scrape
        this.tone(out, t, 1700 * j, 1650 * j, 0.12, 0.07 * v, 'triangle'); this.tone(out, t, 2930 * j, 2800 * j, 0.09, 0.05 * v, 'square'); this.burst(out, t, 0.06, 0.14 * v, 3800, 1.2); break;
      case 'bow': this.burst(out, t, 0.11, 0.1 * v, 2400, 2, 'bandpass', -1700); this.tone(out, t, 190, 120, 0.07, 0.06 * v, 'triangle'); break;
      case 'siege': this.burst(out, t, 0.25, 0.22 * v, 420, 0.8, 'bandpass', -260); this.tone(out, t, 90, 50, 0.3, 0.2 * v); this.burst(out, t + 0.05, 0.3, 0.08 * v, 1800, 1, 'bandpass', -1200); break;
      case 'crash': this.burst(out, t, 0.9, 0.34 * v, 240, 0.5, 'lowpass'); this.tone(out, t, 70, 38, 0.6, 0.26 * v); for (let i = 0; i < 4; i++) this.burst(out, t + 0.08 + i * 0.11 * rnd(), 0.09, 0.12 * v, 900 + rnd() * 1500, 1.5); break;
      case 'death': this.tone(out, t, 150 * j, 70, 0.24, 0.09 * v, 'triangle'); this.burst(out, t + 0.12, 0.12, 0.08 * v, 300, 0.8, 'lowpass'); break;
      case 'chop': this.burst(out, t, 0.07, 0.2 * v, 900 * j, 1.4); this.tone(out, t, 210 * j, 130, 0.09, 0.12 * v, 'triangle'); break;
      case 'mine': this.tone(out, t, 2300 * j, 2250 * j, 0.08, 0.06 * v, 'triangle'); this.tone(out, t, 3400 * j, 3300 * j, 0.05, 0.035 * v); this.burst(out, t, 0.05, 0.12 * v, 1500, 1); break;
      case 'hammer': this.burst(out, t, 0.05, 0.16 * v, 650 * j, 2); this.tone(out, t, 320 * j, 220, 0.06, 0.08 * v, 'square'); break;
      case 'hoof': for (let i = 0; i < 3; i++) { this.tone(out, t + i * 0.09, 130 + rnd() * 40, 70, 0.07, 0.07 * v); this.burst(out, t + i * 0.09, 0.03, 0.05 * v, 500, 1); } break;
      case 'farm': this.burst(out, t, 0.2, 0.05 * v, 2600, 0.7, 'bandpass', -1400); break;
      case 'build': this.pluck(out, 62, t, 0.3 * v, 'lute', 0); this.pluck(out, 69, t + 0.13, 0.3 * v, 'lute', 0); this.pluck(out, 74, t + 0.26, 0.26 * v, 'lute', 0); break;
      case 'train': this.pluck(out, 67, t, 0.22, 'lute', 0); this.pluck(out, 71, t + 0.09, 0.18, 'lute', 0); break;
      case 'research': [60, 64, 67, 72].forEach((m, i) => this.pluck(out, m, t + i * 0.09, 0.2, 'harp', 0.2)); break;
      case 'promo': [62, 66, 69, 74].forEach((m, i) => this.pluck(out, m, t + i * 0.1, 0.28, 'lute', 0.2)); this.tone(out, t + 0.4, 1175, 1170, 1.1, 0.05); this.tone(out, t + 0.4, 2350, 2340, 0.7, 0.02); break;
      case 'age': [55, 59, 62, 67, 71, 74].forEach((m, i) => this.pluck(out, m, t + i * 0.13, 0.3, 'lute', 0.3)); [67, 71, 74, 79].forEach((m, i) => this.flute(out, m, t + 0.3 + i * 0.26, 0.3, 0.1)); this.drum(out, t, 'thump', 0.3); this.drum(out, t + 0.78, 'thump', 0.3); break;
      case 'alert': this.shawm(out, 57, t, 0.3, 0.09); this.shawm(out, 62, t + 0.32, 0.5, 0.1); break;
      case 'diplomacy': this.shawm(out, 60, t, 0.28, 0.07); this.shawm(out, 64, t + 0.3, 0.28, 0.07); this.shawm(out, 67, t + 0.6, 0.5, 0.08); break;
    }
  }

  ui(name: string) {
    const ac = this.ac;
    if (!ac || ac.state !== 'running' || !this.cfg || this.cfg.muted) return;
    if (!this.limited('ui' + name, 45)) return;
    const t = ac.currentTime + 0.003, out = this.uiBus;
    switch (name) {
      case 'select': this.burst(out, t, 0.03, 0.14, 1900, 3); this.tone(out, t, 620, 600, 0.04, 0.05, 'triangle'); break;
      case 'order': this.burst(out, t, 0.035, 0.14, 1100, 3); this.tone(out, t, 420, 380, 0.05, 0.05, 'triangle'); break;
      case 'click': this.burst(out, t, 0.025, 0.12, 2400, 4); break;
      case 'place': this.burst(out, t, 0.08, 0.2, 420, 1.2); this.tone(out, t, 150, 90, 0.09, 0.12); break;
      case 'error': this.tone(out, t, 150, 110, 0.11, 0.12, 'triangle'); this.tone(out, t + 0.12, 120, 90, 0.14, 0.12, 'triangle'); break;
    }
  }

  // ==================================================================== per-frame bookkeeping
  update(g: Game | null, app: App, dt: number) {
    const ac = this.ac;
    if (!ac || !this.cfg) return;
    const now = performance.now() / 1000;
    if (!g) return;
    // ---- what kind of moment is this? (with plenty of hysteresis) ----
    this.heat *= Math.pow(0.5, dt / 14);
    let explored = this.lastExplored;
    if (now - this.viewAt > 0.5) {
      this.viewAt = now;
      explored = 0;
      const ex = g.s.explored;
      for (let i = 0; i < ex.length; i += 7) explored += ex[i];
      if (this.lastExplored >= 0) this.exploreRate = this.exploreRate * 0.9 + Math.max(0, explored - this.lastExplored) * 0.1;
      this.lastExplored = explored;
      this.lookAround(g, app);
      // a defeated enemy earns a short celebration
      g.s.players.forEach((p, i) => { if (this.alive[i] === true && !p.alive && i !== 0 && !g.allied(0, i)) this.stinger('victory'); this.alive[i] = p.alive; });
    }
    const since = now - this.moodSince;
    if (this.cfg.dynamicMusic && this.inGame && this.mood !== 'victory') {
      if (this.mood !== 'warfare' && this.heat > 9) this.setMood('warfare');
      else if (this.mood === 'warfare') { if (this.heat > 2.5) this.quietSince = now; if (since > 35 && now - this.quietSince > 14) this.setMood('peaceful'); }
      else if (this.mood === 'peaceful' && this.exploreRate > 2.2 && since > 30) this.setMood('exploration');
      else if (this.mood === 'exploration' && this.exploreRate < 0.5 && since > 45) this.setMood('peaceful');
    } else if (!this.cfg.dynamicMusic && this.mood !== 'peaceful' && this.mood !== 'victory') this.setMood('peaceful');

    // ---- ambience follows what the camera sees ----
    const v = this.view, t = ac.currentTime;
    const gust = 0.6 + 0.4 * Math.sin(now * 0.23) * Math.sin(now * 0.071 + 1);
    this.wind!.g.gain.setTargetAtTime((0.035 + v.trees * 0.13) * gust, t, 0.6);
    this.wind!.f.frequency.setTargetAtTime(360 + gust * 260, t, 0.8);
    this.leaves!.gain.setTargetAtTime(v.trees * 0.035 * gust, t, 0.5);
    this.water!.gain.setTargetAtTime(Math.min(0.11, v.water * 0.3), t, 0.5);
    if (ac.state !== 'running' || this.cfg.muted || this.cfg.ambient <= 0) return;
    if (now > this.birdAt) { this.birdAt = now + (1.2 + rnd() * 5) / (0.35 + v.trees * 2.2); if (v.trees > 0.02 || rnd() < 0.3) this.chirp(rnd() * 1.6 - 0.8); }
    if (v.farms > 0 && now > this.farmAt) { this.farmAt = now + 7 + rnd() * 16; this.farmSound(rnd() * 1.4 - 0.7); }
    if (v.village > 2 && now > this.villageAt) { this.villageAt = now + 5 + rnd() * 11; this.world(v.smith && rnd() < 0.6 ? 'mine' : 'hammer', 0.55 + rnd() * 0.2, rnd() * 1.6 - 0.8); }
    if (v.bell > 0 && now > this.bellAt) { this.bellAt = now + 70 + rnd() * 90; if (this.bellAt > 0 && now > 20) this.bell(); }

    // ---- work and movement on screen: a sample of it, never every unit ----
    if (now > this.workAt && !app.paused) {
      this.workAt = now + 0.2;
      const ts = TILE * app.cam.zoom, hw = app.vw / ts / 2, hh = app.vh / ts / 2;
      const near = g.unitsNear(app.cam.x, app.cam.y, Math.max(hw, hh) + 1);
      for (let k = 0; k < 2 && near.length; k++) {
        const u = near[(rnd() * near.length) | 0];
        if (Math.abs(u.x - app.cam.x) > hw || Math.abs(u.y - app.cam.y) > hh) continue;
        if (u.owner !== 0 && !g.visible[(u.y | 0) * W + (u.x | 0)]) continue;
        const pan = (u.x - app.cam.x) / hw, o = u.order;
        if (u.type === 'villager' && o) {
          if (o.t === 'gather' && o.phase === 3) this.world('chop', 0.15, pan);
          else if (o.t === 'gather' && o.phase === 1) this.world(o.kind === 'wood' ? 'chop' : o.kind === 'food' ? (g.buildings.has(o.node) ? 'farm' : '') : 'mine', 0.15, pan);
          else if (o.t === 'build' || o.t === 'repair') this.world('hammer', 0.1, pan);
        } else if (u.moving && UNITS[u.type].cls === 'cavalry') this.world('hoof', 0.3, pan);
      }
    }
  }

  /** Sample what is on screen: trees, water, farms, buildings. */
  private lookAround(g: Game, app: App) {
    const ts = TILE * app.cam.zoom, hw = app.vw / ts / 2, hh = app.vh / ts / 2;
    const x0 = Math.max(0, Math.floor(app.cam.x - hw)), x1 = Math.min(W - 1, Math.ceil(app.cam.x + hw)), y0 = Math.max(0, Math.floor(app.cam.y - hh)), y1 = Math.min(H - 1, Math.ceil(app.cam.y + hh));
    let n = 0, trees = 0, water = 0;
    const tk = g.s.treeKind, ter = g.map.terrain, ex = g.s.explored;
    for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) { const i = y * W + x; n++; if (!ex[i]) continue; if (tk[i] === 1) trees++; else if (ter[i] === T_WATER || ter[i] === T_SHALLOW) water++; }
    const v = this.view;
    v.trees = n ? trees / n : 0; v.water = n ? water / n : 0;
    v.farms = 0; v.village = 0; v.smith = 0; v.bell = 0;
    for (const b of g.buildingsNear(app.cam.x, app.cam.y, Math.max(hw, hh))) {
      if (b.owner !== 0 && !(b.seen & 1)) continue;
      if (b.type === 'farm' || b.type === 'mill' || b.type === 'stable') v.farms++;
      if (b.type === 'blacksmith' || b.type === 'siegeWorkshop') v.smith++;
      if (b.type === 'monastery' || b.type === 'townCenter') v.bell++;
      if (b.progress >= 1 && b.type !== 'farm') v.village++;
    }
  }
}
