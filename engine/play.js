// What a score sounds like, as samples: pure functions, so that they can be tested without a speaker. `heard` lays the bars out in
// the order they are played, in seconds; `events` says what each note does there; `render` writes the whole of it, two channels.
import { beatsIn, keyAt, pitchOn, starts, stepOf, tempoAt } from './edit.js';

const EPS = 1e-6;
const LOUD = { ppp: 26, pp: 38, p: 52, mp: 68, mf: 82, f: 98, ff: 112, fff: 124, sfz: 118, fp: 98 };

// The bars as they are heard, each { bar, from, to (sixteenths), at (seconds), tick (seconds a sixteenth takes) }.
export function heard(score, { order, bars, speed = 1 } = {}) {
  const lines = starts(score);
  let list = order ?? Array.from({ length: score.bars }, (_, i) => i);
  if (bars) list = Array.from({ length: bars.to - bars.from + 1 }, (_, i) => bars.from + i);
  let at = 0;
  return list.map((bar) => {
    const tick = 15 / tempoAt(score, bar) / speed;
    const one = { bar, from: lines[bar], to: lines[bar + 1], at, tick };
    at += (one.to - one.from) * tick;
    return one;
  });
}
export const seconds = (plan) => (plan.length ? plan.at(-1).at + (plan.at(-1).to - plan.at(-1).from) * plan.at(-1).tick : 0);
// The sixteenth of the song sounding after `time` seconds of a plan.
export function tickAt(plan, time) {
  const one = plan.findLast((s) => s.at <= time + EPS) ?? plan[0];
  return one ? Math.min(one.to - EPS, one.from + (time - one.at) / one.tick) : 0;
}
export const secondAt = (plan, tick) => {
  const one = plan.find((s) => tick >= s.from - EPS && tick < s.to - EPS);
  return one ? one.at + (tick - one.from) * one.tick : 0;
};

// Off the beat, eighths come late when a song swings: 50 is straight, 67 is a triplet's third eighth.
export function swung(into, swing) {
  if (!swing || swing <= 50 || Math.abs(into * 2 - Math.round(into * 2)) > EPS) return into;
  const beat = Math.floor(into / 4 + EPS) * 4,
    x = into - beat,
    late = (4 * swing) / 100;
  return beat + (x < 2 ? (x * late) / 2 : late + ((x - 2) * (4 - late)) / 2);
}

export function levels(part) {
  let now = LOUD.mf;
  return part.notes.map((n) => {
    if (n.dynamic) now = LOUD[n.dynamic];
    let level = now;
    for (const s of part.spans || [])
      if ((s.kind === 'crescendo' || s.kind === 'diminuendo') && s.start <= n.start && n.start < s.end)
        level += ((s.kind === 'crescendo' ? 24 : -24) * (n.start - s.start)) / (s.end - s.start);
    if (n.marks?.includes('accent')) level *= 1.18;
    if (n.marks?.includes('marcato')) level *= 1.3;
    return Math.max(1, Math.min(127, level)) / LOUD.mf;
  });
}

// Everything a voice's notes strike: { at, hold (seconds), pitch, level, to (the pitch it slides to) }.
export function events(score, part, plan) {
  const found = [],
    loud = levels(part);
  // Which notes each bar has, once: a long song would be read through again for every bar of it.
  const inBar = new Map(),
    lines = [...new Map(plan.map((s) => [s.bar, s])).values()].sort((x, y) => x.from - y.from);
  let k = 0;
  part.notes.forEach((n, i) => {
    while (k < lines.length && n.start >= lines[k].to - EPS) k++;
    const line = lines[k];
    if (line && n.start >= line.from - EPS) inBar.set(line.bar, [...(inBar.get(line.bar) ?? []), i]);
  });
  const slurs = (part.spans || []).filter((s) => s.kind === 'slur');
  for (const { bar, from, at, tick } of plan)
    for (const i of inBar.get(bar) ?? []) {
      const n = part.notes[i];
      const marks = n.marks || [],
        level = loud[i],
        after = part.notes[i + 1];
      const begin = at + swung(n.start - from, score.swing) * tick;
      let hold = at + swung(n.start + n.length - from, score.swing) * tick - begin;
      if (marks.includes('staccatissimo')) hold *= 0.3;
      else if (marks.includes('staccato')) hold *= 0.5;
      const slur = slurs.some((s) => s.start <= n.start && n.start + n.length < s.end);
      const { fifths } = keyAt(score, bar),
        above = pitchOn(stepOf(n.pitch, fifths, n.spell) + 1, fifths),
        below = pitchOn(stepOf(n.pitch, fifths, n.spell) - 1, fifths);
      const add = (pitch, t, d, more = {}) => found.push({ at: t, hold: d, pitch, level, ...more });
      (n.grace || []).forEach((g, k, all) => add(g, Math.max(0, begin - 0.07 * (all.length - k)), 0.06));
      const run = (pitches, each) => {
        // An ornament, then the note for what is left.
        const short = Math.min(each, hold / (pitches.length + 1));
        pitches.forEach((p, k) => add(p, begin + k * short, short));
        add(n.pitch, begin + pitches.length * short, hold - pitches.length * short);
      };
      if (marks.includes('trill')) {
        const times = Math.max(2, Math.floor(hold / 0.075));
        for (let k = 0; k < times; k++) add(k % 2 ? above : n.pitch, begin + (k * hold) / times, hold / times);
      } else if (marks.includes('tremolo')) {
        const times = Math.max(2, Math.round(hold / (tick / 2)));
        for (let k = 0; k < times; k++) add(n.pitch, begin + (k * hold) / times, hold / times);
      } else if (marks.includes('mordent')) run([n.pitch, below], 0.07);
      else if (marks.includes('inverted mordent')) run([n.pitch, above], 0.07);
      else if (marks.includes('turn')) run([above, n.pitch, below], 0.09);
      else add(n.pitch, begin, hold + (slur ? 0.04 : 0), marks.includes('slide') && after ? { to: after.pitch } : {});
      const chord = [...(n.chord || [])].sort((a, b) => a - b);
      chord.forEach((p, k) => {
        const late = marks.includes('arpeggio') ? 0.035 * (k + 1) : 0;
        add(p, begin + late, Math.max(0.03, hold - late));
      });
    }
  return found;
}

// Each sound: its partials [multiple, level, decay a second], attack, how fast it dies away held, and how fast let go.
const SOUNDS = {
  tine: { partials: [[1, 1, 0], [2, 0.73, 2], [3, 0.39, 3], [6.02, 0.24, 8]], attack: 0.004, fade: 1.55, release: 0.035, level: 0.26 },
  piano: { partials: [[1, 1, 0], [2, 0.62, 0.7], [3, 0.4, 1.5], [4.01, 0.25, 2.5], [5.02, 0.14, 4], [7.05, 0.07, 6]], attack: 0.002, fade: 1.9, release: 0.06, level: 0.24 },
  organ: { partials: [[0.5, 0.35, 0], [1, 1, 0], [2, 0.6, 0], [3, 0.3, 0], [4, 0.35, 0], [8, 0.12, 0]], attack: 0.012, fade: 0, release: 0.02, level: 0.13 },
  strings: { partials: [[1, 1, 0], [2, 0.55, 0], [3, 0.42, 0], [4, 0.26, 0], [5, 0.2, 0], [6, 0.12, 0]], attack: 0.09, fade: 0, release: 0.12, level: 0.13, vibrato: 0.005 },
  guitar: { partials: [[1, 1, 0.4], [2, 0.7, 1.6], [3, 0.5, 2.6], [4, 0.26, 4], [5, 0.2, 5], [6, 0.12, 7]], attack: 0.002, fade: 1.5, release: 0.05, level: 0.22 },
  bass: { partials: [[1, 1, 0], [2, 0.55, 1.4], [3, 0.24, 3], [4, 0.1, 5]], attack: 0.005, fade: 0.9, release: 0.04, level: 0.33 },
  flute: { partials: [[1, 1, 0], [2, 0.18, 0], [3, 0.07, 0]], attack: 0.05, fade: 0, release: 0.06, level: 0.22, vibrato: 0.004 },
  brass: { partials: [[1, 0.8, 0], [2, 0.8, 0], [3, 0.7, 0], [4, 0.45, 0], [5, 0.3, 0], [6, 0.2, 0], [7, 0.1, 0]], attack: 0.035, fade: 0.15, release: 0.05, level: 0.1 },
  choir: { partials: [[1, 1, 0], [2, 0.45, 0], [3, 0.5, 0], [4, 0.14, 0], [5, 0.08, 0]], attack: 0.11, fade: 0, release: 0.16, level: 0.15, vibrato: 0.007 },
  marimba: { partials: [[1, 1, 3], [3.93, 0.45, 12], [9.2, 0.14, 22]], attack: 0.001, fade: 3, release: 0.12, level: 0.34 },
};
export const SOUND_NAMES = Object.keys(SOUNDS);

// How long a note is heard, its ringing on included.
export const ringing = ({ hold }, sound = 'tine') => hold + (SOUNDS[sound] ?? SOUNDS.tine).release * 4;
// Adds one struck note to the two channels.
export function strike(left, right, rate, { at, hold, pitch, level = 1, to }, sound = 'tine', pan = 0) {
  const { partials, attack, fade, release, level: own, vibrato } = SOUNDS[sound] ?? SOUNDS.tine;
  const base = 440 * 2 ** ((pitch - 69) / 12),
    first = Math.round(rate * at);
  const count = Math.min(Math.round((hold + release * 4) * rate), left.length - first);
  const [gl, gr] = [Math.min(1, 1 - pan) * own * level, Math.min(1, 1 + pan) * own * level];
  const kept = partials.filter(([m]) => base * m < rate / 2.2);
  const plain = to === undefined && !vibrato;
  let turn = 0;
  for (let i = Math.max(0, -first); i < count; i++) {
    const t = i / rate;
    let phase = 2 * Math.PI * base * t;
    if (!plain) {
      let f = base;
      // A slide leaves the note in its last third.
      if (to !== undefined && t > hold * 0.65) f *= 2 ** (((to - pitch) / 12) * Math.min(1, (t - hold * 0.65) / (hold * 0.35)));
      if (vibrato) f *= 1 + vibrato * Math.min(1, t * 3) * Math.sin(2 * Math.PI * 5.2 * t);
      turn += (2 * Math.PI * f) / rate;
      phase = turn;
    }
    let sum = 0;
    for (const [m, a, d] of kept) sum += a * Math.sin(m * phase) * (d ? Math.exp(-d * t) : 1);
    const over = t - hold * (fade ? 0.86 : 1);
    const shape = (1 - Math.exp(-t / attack)) * Math.exp(-fade * t - (over > 0 ? over / release : 0));
    left[first + i] += gl * shape * sum;
    right[first + i] += gr * shape * sum;
  }
}

// A recording slower or faster at the same pitch: overlapping grains, each laid where it fits the last one best.
export function stretched(data, speed, rate) {
  if (speed === 1) return data;
  const grain = Math.round(rate * 0.06),
    hop = grain >> 1,
    reach = Math.round(rate * 0.012);
  const out = new Float32Array(Math.ceil(data.length / speed) + grain);
  const fade = Float32Array.from({ length: grain }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / grain));
  let last = 0;
  for (let to = 0; to + grain < out.length; to += hop) {
    let from = Math.round(to * speed);
    if (from + grain + reach >= data.length) break;
    if (to) {
      let best = -Infinity,
        shift = 0;
      for (let s = -reach; s <= reach; s += 8) {
        if (from + s < 0) continue;
        let like = 0;
        for (let i = 0; i < hop; i += 8) like += data[from + s + i] * (data[last + hop + i] || 0);
        if (like > best) [best, shift] = [like, s];
      }
      from += shift;
    }
    for (let i = 0; i < grain; i++) out[to + i] += data[from + i] * fade[i];
    last = from;
  }
  return out;
}

// What a plan sounds, in order: `notes` to strike, each with its sound and side, and `takes`, stretches of recordings
// { audio, at, from, length (seconds, `from` in the recording at this speed), gain, pan }.
export function cues(score, { mode = 'both', muted = new Set(), solo = null, plan, speed = 1, metronome = false }) {
  const notes = [],
    takes = [];
  score.parts.forEach((part, i) => {
    if (solo != null ? i !== solo : muted.has(i)) return;
    const volume = part.volume ?? 1,
      pan = part.pan ?? 0;
    if (mode !== 'notes')
      for (const c of part.clips) {
        // A recording is as fast as its song.
        const tick = 15 / score.bpm / speed;
        let last = null;
        for (const s of plan) {
          const a = Math.max(s.from, c.at * 16),
            b = Math.min(s.to, (c.at + c.bars) * 16);
          if (b <= a) continue;
          let from = (c.start * 16 + a - c.at * 16 - (c.offset || 0)) * tick,
            at = s.at + (a - s.from) * s.tick,
            length = (b - a) * tick;
          // Nothing before the recording starts.
          if (from < 0) [at, length, from] = [at - from, length + from, 0];
          if (length <= 0) continue;
          // On over the bar line in one breath.
          if (last && Math.abs(last.at + last.length - at) < 1e-4 && Math.abs(last.from + last.length - from) < 1e-4) last.length += length;
          else takes.push((last = { audio: c.audio, at, from, length, gain: 0.72 * volume, pan }));
        }
      }
    if (mode !== 'takes' || !part.clips.length)
      for (const e of events(score, part, plan)) notes.push({ ...e, level: e.level * volume, sound: part.sound ?? 'tine', pan });
  });
  if (metronome)
    for (const s of plan)
      beatsIn(score, s.bar).forEach((beat, k) => {
        const strong = k === 0 && !(s.bar === 0 && score.pickup);
        notes.push({ at: s.at + Math.max(0, beat) * s.tick, hold: 0.02, pitch: strong ? 96 : 88, level: 0.7, sound: 'marimba', pan: 0 });
      });
  const order = (a, b) => a.at - b.at;
  return { notes: notes.sort(order), takes: takes.sort(order) };
}
// The two channels of a whole song, for a file. `takes` holds each recording's samples by its name.
export function render(score, { rate, takes = new Map(), speed = 1, ...how }) {
  const { plan } = how,
    length = Math.max(1, Math.round(rate * seconds(plan)));
  const left = new Float32Array(length),
    right = new Float32Array(length),
    slow = new Map();
  const all = cues(score, { ...how, speed });
  for (const c of all.takes) {
    if (!slow.has(c.audio)) slow.set(c.audio, stretched(takes.get(c.audio) ?? new Float32Array(0), speed, rate));
    const data = slow.get(c.audio),
      [from, to] = [Math.round(c.from * rate), Math.round(c.at * rate)];
    const count = Math.min(Math.round(c.length * rate), data.length - from, length - to);
    const [gl, gr] = [Math.min(1, 1 - c.pan) * c.gain, Math.min(1, 1 + c.pan) * c.gain];
    for (let j = 0; j < count; j++) {
      left[to + j] += data[from + j] * gl;
      right[to + j] += data[from + j] * gr;
    }
  }
  for (const e of all.notes) strike(left, right, rate, e, e.sound, e.pan);
  let peak = 0;
  for (const side of [left, right]) for (const v of side) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.9) for (const side of [left, right]) for (let i = 0; i < length; i++) side[i] *= 0.9 / peak;
  return [left, right];
}
