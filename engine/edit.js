// Every edit a score can take, as pure functions: the page's keys, menus and mouse use them, and so does Pi (the plugin keeps a
// copy). A command takes the score and what is picked, and answers { score, sel } with a new score and what is picked after it,
// or null when nothing changes. It throws, in words, when the music can't take it. The score given stays as it was.
//
// Times are sixteenths from the start of the song, whole or fractions of one: multiples of 1/1260, so that the same time is the
// same number here and in the engine (`q`). Picked is a stretch of time over one voice or several,
// { p, last, from, to, bars }: `last` the last voice of several, `bars` true when whole measures were picked. A stretch in which
// no note starts is a rest.

export const FINE = 1260;
export const q = (x) => Math.round(x * FINE) / FINE;
// Recordings count in whole notes, as finely.
const w = (x) => Math.round(x * FINE * 16) / (FINE * 16);
const EPS = 1e-6;
const BARS_MAX = 128;
const copy = (x) => structuredClone(x);
const end = (n) => q(n.start + n.length);
const fail = (text) => {
  throw Error(text);
};

// ---- Bars, beats and keys

const at = (list, bar) => (list || []).findLast((x) => x.bar <= bar);
export const meterAt = (score, bar) => at(score.meters, bar) ?? { bar: 0, beats: 4, unit: 4 };
export const keyAt = (score, bar) => at(score.keys, bar) ?? { bar: 0, fifths: 0, minor: false };
export const tempoAt = (score, bar) => at(score.tempos, bar)?.bpm ?? score.bpm;
export const signAt = (score, bar) => (score.signs || []).find((s) => s.bar === bar) ?? { bar };

// Where each bar starts, and the song ends.
export function starts(score) {
  const found = [0];
  for (let b = 0; b < score.bars; b++) {
    const { beats, unit } = meterAt(score, b);
    found.push(q(found[b] + (b === 0 && score.pickup ? score.pickup : (16 * beats) / unit)));
  }
  return found;
}
export const total = (score) => starts(score).at(-1);
export function barOf(score, time) {
  const found = starts(score);
  return Math.max(0, Math.min(score.bars - 1, found.findLastIndex((s) => s <= time + EPS)));
}
// Where the beats of a bar start, counted from it: 6/8 goes in two.
export function beatsIn(score, bar) {
  const { beats, unit } = meterAt(score, bar);
  const one = 16 / unit;
  let sizes = Array(beats).fill(1);
  if (unit >= 8 && beats % 3 === 0 && beats > 3) sizes = Array(beats / 3).fill(3);
  else if (unit >= 8 && beats === 5) sizes = [3, 2];
  else if (unit >= 8 && beats > 4)
    sizes = beats % 2 ? [...Array((beats - 3) / 2).fill(2), 3] : Array(beats / 2).fill(2);
  else if (unit >= 8) sizes = [beats];
  let sum = 0;
  const found = sizes.map((size) => (sum += size) - size).map((x) => x * one);
  if (bar || !score.pickup) return found;
  const full = 16 / (unit / beats);
  return found.map((x) => x - (full - score.pickup)).filter((x) => x >= -EPS);
}
// "3 · 2 &": a bar, a beat of it and where in that. One bar alone needs no number.
export function placeName(score, time) {
  const bar = barOf(score, time),
    into = time - starts(score)[bar],
    { unit } = meterAt(score, bar);
  const one = 16 / unit,
    beat = Math.floor(into / one + EPS),
    rest = q(into - beat * one) / one;
  const said = { 0: '', 0.25: ' e', 0.5: ' &', 0.75: ' a' }[rest] ?? ' + ' + lengthName(rest * one);
  const number = score.pickup ? bar : bar + 1;
  return (score.bars > 1 ? number + ' · ' : '') + (beat + 1) + said;
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLATS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const STEPS = [0, 2, 4, 5, 7, 9, 11];
const LETTERS = 'CDEFGAB';
export const signature = (fifths) =>
  Object.fromEntries(
    [...(fifths > 0 ? 'FCGDAEB'.slice(0, fifths) : 'BEADGCF'.slice(0, -fifths))].map((s) => [s, Math.sign(fifths)]),
  );
// { letter, alter, octave } of a pitch as it is written in a key.
export function spelled(pitch, fifths = 0, spell = '') {
  if (!spell)
    for (const [letter, alter] of Object.entries(signature(fifths)))
      if ((STEPS[LETTERS.indexOf(letter)] + alter + 12) % 12 === pitch % 12)
        return { letter, alter, octave: Math.floor((pitch - alter) / 12) - 1 };
  const said = (spell === 'flat' || (!spell && fifths < 0) ? FLATS : NAMES)[pitch % 12];
  return { letter: said[0], alter: said[1] === '♯' ? 1 : said[1] ? -1 : 0, octave: Math.floor(pitch / 12) - 1 };
}
export function name(pitch, fifths = 0, spell = '') {
  const { letter, alter, octave } = spelled(pitch, fifths, spell);
  return letter + (alter > 0 ? '♯' : alter < 0 ? '♭' : '') + octave;
}
// The diatonic step a pitch is written on, C-1 as 0.
export function stepOf(pitch, fifths = 0, spell = '') {
  const { letter, octave } = spelled(pitch, fifths, spell);
  return (octave + 1) * 7 + LETTERS.indexOf(letter);
}
// The pitch the key has on a step.
export function pitchOn(step, fifths = 0) {
  const letter = LETTERS[((step % 7) + 7) % 7];
  return Math.floor(step / 7) * 12 + STEPS[LETTERS.indexOf(letter)] + (signature(fifths)[letter] ?? 0);
}
export const KEYS = 'Cb Gb Db Ab Eb Bb F C G D A E B F# C#'.split(' ').map((k) => k.replace('b', '♭').replace('#', '♯'));
export const MINORS = 'Ab Eb Bb F C G D A E B F# C# G# D# A#'
  .split(' ')
  .map((k) => k.replace('b', '♭').replace('#', '♯') + ' minor');

const SIGNS = [
  [32, 'double whole'],
  [24, 'dotted whole'],
  [16, 'whole'],
  [12, 'dotted half'],
  [8, 'half'],
  [6, 'dotted quarter'],
  [4, 'quarter'],
  [3, 'dotted 8th'],
  [2, '8th'],
  [1.5, 'dotted 16th'],
  [1, '16th'],
  [0.75, 'dotted 32nd'],
  [0.5, '32nd'],
  [0.25, '64th'],
];
// A length as musicians say it, tied where no single sign has it: 5 is a quarter + 16th.
export function lengthName(length) {
  const said = [];
  for (let left = length; left > EPS; ) {
    const sign = SIGNS.find(([each]) => each <= left + EPS);
    if (!sign) return said.join(' + ') || 'part of a 64th';
    said.push(sign[1]);
    left -= sign[0];
  }
  return said.join(' + ');
}
// With or without its dot; null where there is no such sign.
export function dotted(length) {
  if ([0.5, 1, 2, 4, 8, 16].includes(length)) return length * 1.5;
  return [0.75, 1.5, 3, 6, 12, 24].includes(length) ? length / 1.5 : null;
}

// ---- What is picked

const lastOf = (sel) => sel.last ?? sel.p;
const voices = (sel) => Array.from({ length: lastOf(sel) - sel.p + 1 }, (_, i) => sel.p + i);
const inside = (n, { from, to }) => n.start >= from - EPS && n.start < to - EPS;
export const notesIn = (score, sel) => voices(sel).flatMap((p) => score.parts[p]?.notes.filter((n) => inside(n, sel)) ?? []);
export const pick = (p, n) => ({ p, from: n.start, to: end(n) });
export const pickAll = (score) => ({ p: 0, last: score.parts.length - 1, from: 0, to: total(score), bars: true });
// The measures `a` to `b` of voices `p` to `last`.
export function pickBars(score, p, last, a, b = a) {
  const found = starts(score);
  return { p: Math.min(p, last), last: Math.max(p, last), from: found[Math.min(a, b)], to: found[Math.max(a, b) + 1], bars: true };
}
// The first and last measure of what is picked.
export const barsOf = (score, sel) => [barOf(score, sel.from), barOf(score, Math.max(sel.from, sel.to - EPS * 10))];
// Both, and everything between them.
export const joined = (a, b) => ({
  p: Math.min(a.p, b.p),
  last: Math.max(lastOf(a), lastOf(b)),
  from: Math.min(a.from, b.from),
  to: Math.max(a.to, b.to),
  ...(a.bars && b.bars ? { bars: true } : {}),
});
// Notes picked, not measures.
const plainSel = ({ bars, ...sel }) => sel;
export function step(score, sel, by) {
  const { notes } = score.parts[sel.p];
  const next = by > 0 ? notes.find((n) => n.start >= sel.to - EPS) : notes.findLast((n) => n.start < sel.from - EPS);
  return next ? pick(sel.p, next) : { p: sel.p, from: sel.from, to: sel.to };
}
export function stretch(score, sel, by) {
  if (by > 0) return { ...plainSel(sel), to: Math.max(sel.to, step(score, sel, 1).to) };
  const found = score.parts[sel.p].notes.filter((n) => inside(n, sel));
  return found.length < 2 ? sel : { ...plainSel(sel), to: end(found.at(-2)) };
}
// The measure after what is picked, or before it; with `more`, that one too.
export function stepBar(score, sel, by, more = false) {
  const [a, b] = barsOf(score, sel);
  if (more) return pickBars(score, sel.p, lastOf(sel), a, Math.max(a, Math.min(score.bars - 1, sel.bars || by < 0 ? b + by : b)));
  const to = Math.max(0, Math.min(score.bars - 1, sel.bars ? (by > 0 ? b : a) + by : by > 0 ? b + 1 : barStart(score, sel) ? a - 1 : a));
  if (sel.bars) return pickBars(score, sel.p, lastOf(sel), to);
  const from = starts(score)[to],
    n = score.parts[sel.p].notes.find((x) => x.start >= from - EPS);
  return n && n.start < starts(score)[to + 1] ? pick(sel.p, n) : pickBars(score, sel.p, sel.p, to);
}
const barStart = (score, sel) => starts(score).some((s) => Math.abs(s - sel.from) < EPS);
// One staff more up (-1) or down.
export function stretchVoices(score, sel, by) {
  const last = Math.max(sel.p, Math.min(score.parts.length - 1, lastOf(sel) + by));
  return { ...sel, last };
}
export function pickedName(score, sel) {
  const several = lastOf(sel) > sel.p ? ' in ' + (lastOf(sel) - sel.p + 1) + ' voices' : '';
  if (sel.bars) {
    const [a, b] = barsOf(score, sel).map((x) => (score.pickup ? x : x + 1));
    return (a === b ? 'Measure ' + a : 'Measures ' + a + ' to ' + b) + several;
  }
  const found = notesIn(score, sel);
  if (!found.length) return 'Rest · ' + lengthName(writtenLength(score, sel, q(sel.to - sel.from)));
  if (found.length > 1 || several) return found.length + ' notes' + several;
  const [n] = found,
    { fifths } = keyAt(score, barOf(score, n.start));
  const pitches = [n.pitch, ...(n.chord || [])].sort((a, b) => a - b).map((x) => name(x, fifths, n.spell));
  return pitches.join(' ') + ' · ' + lengthName(writtenLength(score, sel, n.length));
}
const tupletAt = (part, time) => (part.tuplets || []).find((t) => t.start <= time + EPS && time < t.start + t.length - EPS);
// The length on paper of a stretch that lasts `length`: an eighth of a triplet lasts 4/3.
export function writtenLength(score, sel, length) {
  const t = tupletAt(score.parts[sel.p], sel.from);
  return t ? q((length * t.n) / t.m) : length;
}

// ---- Keeping a score whole

// Clears a stretch of a voice. A note held into it is cut; one that lasts past it goes, or with `tails` comes in after it.
function carve(part, from, to, tails) {
  part.notes = part.notes.flatMap((n) => {
    if (end(n) <= from + EPS || n.start >= to - EPS) return [n];
    if (n.start < from - EPS) return [{ ...n, length: q(from - n.start) }];
    return tails && end(n) > to + EPS ? [{ ...n, start: to, length: q(end(n) - to) }] : [];
  });
}
// The recordings of a voice, silent from `from` to `to`. Clips count in whole notes.
function silence(part, from, to) {
  part.clips = part.clips.flatMap((c) => [slice(c, -Infinity, from), slice(c, to, Infinity)].filter(Boolean));
}
function slice(c, from, to) {
  const a = Math.max(c.at, from / 16),
    b = Math.min(c.at + c.bars, to / 16);
  return b - a > EPS ? { ...c, at: w(a), start: w(c.start + a - c.at), bars: w(b - a) } : null;
}
const FIELDS = ['tuplets', 'spans'];
function tidy(score) {
  for (const part of score.parts) {
    part.notes.sort((a, b) => a.start - b.start);
    part.clips.sort((a, b) => a.at - b.at);
    if (part.tuplets)
      part.tuplets = part.tuplets
        .filter((t) => part.notes.some((n) => n.start < t.start + t.length - EPS && end(n) > t.start + EPS))
        .sort((a, b) => a.start - b.start);
    if (part.spans)
      part.spans = part.spans.filter((s) => part.notes.some((n) => n.start >= s.start - EPS && n.start < s.end - EPS));
    for (const f of FIELDS) if (part[f] && !part[f].length) delete part[f];
  }
  score.sections?.sort((a, b) => a.bar - b.bar);
  for (const f of ['keys', 'meters', 'tempos', 'signs', 'chords', 'texts']) {
    if (!score[f]) continue;
    score[f].sort((a, b) => (a.bar ?? a.at) - (b.bar ?? b.at));
    if (!score[f].length) delete score[f];
  }
  if (!score.pickup) delete score.pickup;
  return score;
}
// The song long enough for its notes; a recording that ran to its end still does.
function fit(score) {
  const was = total(score);
  const need = Math.max(0, ...score.parts.flatMap((p) => p.notes.map(end)));
  while (total(score) < need - EPS) {
    if (score.bars >= BARS_MAX) fail('A song is 128 measures at most.');
    score.bars++;
  }
  const now = total(score);
  if (now > was + EPS)
    for (const part of score.parts)
      for (const c of part.clips) if (Math.abs((c.at + c.bars) * 16 - was) < EPS) c.bars = w(now / 16 - c.at);
}
function changed(score, sel, fn) {
  const next = copy(score);
  const after = fn(next) || sel;
  fit(next);
  tidy(next);
  return { score: next, sel: after };
}
const eachNote = (score, sel, fn) =>
  notesIn(score, sel).length ? changed(score, sel, (next) => void notesIn(next, sel).forEach((n) => fn(n, next))) : null;
function checked(pitch) {
  return pitch < 24 || pitch > 96 ? fail('The range is C1 to C7.') : pitch;
}
const fifthsAt = (score, n) => keyAt(score, barOf(score, n.start)).fifths;
const drop = (n, field) => {
  if (n[field] !== undefined && !n[field].length) delete n[field];
};

// ---- Pitch

export function transposed(score, sel, semitones) {
  if (!semitones) return null;
  return eachNote(score, sel, (n, next) => {
    n.pitch = checked(n.pitch + semitones);
    if (n.chord) n.chord = n.chord.map((x) => checked(x + semitones));
    if (n.grace) n.grace = n.grace.map((x) => checked(x + semitones));
    if (semitones % 12 === 0) return;
    // Up in sharps, down in flats, but for what the key has.
    delete n.spell;
    const fifths = fifthsAt(next, n);
    if (!fifths && semitones === -1 && FLATS[n.pitch % 12].length > 1) n.spell = 'flat';
  });
}
// Along the scale of the key.
export function stepped(score, sel, steps) {
  return eachNote(score, sel, (n, next) => {
    const fifths = fifthsAt(next, n);
    const move = (x) => checked(pitchOn(stepOf(x, fifths, n.spell) + steps, fifths));
    n.pitch = move(n.pitch);
    if (n.chord) n.chord = n.chord.map(move);
    delete n.spell;
  });
}
// The other way to write a black key.
export function respelled(score, sel) {
  return eachNote(score, sel, (n, next) => {
    if (NAMES[n.pitch % 12].length < 2) return;
    const now = spelled(n.pitch, fifthsAt(next, n), n.spell).alter;
    n.spell = now > 0 ? 'flat' : 'sharp';
  });
}
// The letter stays, its sign becomes this one: -1 flat, 0 natural, 1 sharp.
export function altered(score, sel, alter) {
  return eachNote(score, sel, (n, next) => {
    const now = spelled(n.pitch, fifthsAt(next, n), n.spell);
    n.pitch = checked(n.pitch - now.alter + alter);
    delete n.spell;
    if (alter && NAMES[n.pitch % 12].length > 1) n.spell = alter > 0 ? 'sharp' : 'flat';
  });
}
// The pitch of a letter in the key, nearest what is sung just before: D after C3 is D3.
export function lettered(score, sel, letter) {
  const degree = LETTERS.indexOf(letter.toUpperCase());
  if (degree < 0) return null;
  const { notes } = score.parts[sel.p];
  const near = notes.findLast((n) => n.start < sel.from - EPS) ?? notes.find((n) => n.start >= sel.from - EPS);
  const fifths = keyAt(score, barOf(score, sel.from)).fifths;
  const on = pitchOn(degree, fifths);
  return Math.min(96, Math.max(24, on + 12 * Math.ceil(((near?.pitch ?? 60) - on) / 12 - 0.5)));
}
// Another note of the chord, or one less where it is there already.
export function chorded(score, sel, pitch) {
  const [note] = notesIn(score, { ...sel, last: sel.p });
  if (!note) return null;
  return changed(score, sel, (next) => {
    const [n] = notesIn(next, { ...sel, last: sel.p });
    const all = new Set([n.pitch, ...(n.chord || [])]);
    if (all.has(pitch) && all.size > 1) all.delete(pitch);
    else all.add(checked(pitch));
    if (all.size > 10) fail('A chord is ten notes at most.');
    n.pitch = all.has(n.pitch) ? n.pitch : Math.max(...all);
    n.chord = [...all].filter((x) => x !== n.pitch).sort((a, b) => a - b);
    drop(n, 'chord');
  });
}
// The interval above the top note (below the bottom one for less than 0), along the scale: 3 is a third.
export function intervaled(score, sel, interval) {
  const [n] = notesIn(score, { ...sel, last: sel.p });
  if (!n) return null;
  const fifths = fifthsAt(score, n),
    all = [n.pitch, ...(n.chord || [])];
  const from = interval > 0 ? Math.max(...all) : Math.min(...all);
  return chorded(score, sel, pitchOn(stepOf(from, fifths, n.spell) + interval - Math.sign(interval), fifths));
}

// ---- Time

// What is picked made `length` long, on paper: in a triplet it lasts two thirds of that. In place, a longer one covers what
// follows and a shorter note leaves a rest; after a changed rest the next note comes in sooner or later and ends where it did.
// With `push` all that follows in its voice moves along.
export function lasting(score, sel, written, push) {
  if (!(written > 0)) return null;
  if (sel.bars || lastOf(sel) > sel.p) {
    const found = notesIn(score, sel);
    if (!found.length) return null;
    return changed(score, sel, (next) => {
      for (const p of voices(sel)) even(next.parts[p], { ...sel, p, last: p }, written);
    });
  }
  const found = notesIn(score, sel);
  const t = tupletAt(score.parts[sel.p], sel.from);
  const length = t ? q((written * t.m) / t.n) : written;
  if (found.length === 1 && Math.abs(found[0].length - length) < EPS) return null;
  if (!found.length && Math.abs(sel.to - sel.from - length) < EPS) return null;
  if (t && found.length < 2 && (found[0]?.start ?? sel.from) + length > t.start + t.length + EPS)
    fail('That is longer than what is left of the tuplet.');
  return changed(score, sel, (next) => {
    const part = next.parts[sel.p];
    if (!found.length) {
      const later = part.notes.find((n) => n.start > sel.from + EPS);
      if (!later) fail('Nothing comes after this rest, so it lasts to the end.');
      // A long rest is drawn as several signs: the whole of it changes by as much as the one picked.
      const by = q(length - (sel.to - sel.from));
      if (push) slide(part, sel.from, by);
      else if (by > 0) carve(part, sel.from, q(later.start + by), true);
      else {
        later.start = q(later.start + by);
        later.length = q(later.length - by);
      }
      return { ...sel, to: q(sel.from + length) };
    }
    const mine = notesIn(next, sel);
    if (push) {
      let grown = 0;
      for (const n of mine.toReversed()) {
        const by = q(length - n.length);
        grown += by;
        slide(part, n.start, by);
        n.length = length;
      }
      return { ...sel, from: mine[0].start, to: mine.length > 1 ? q(sel.to + grown) : end(mine[0]) };
    }
    if (mine.length === 1) {
      const [n] = mine;
      part.notes = part.notes.filter((x) => x !== n);
      carve(part, n.start, q(n.start + length), true);
      part.notes.push({ ...n, length });
      return { ...sel, from: n.start, to: q(n.start + length) };
    }
    even(part, sel, written);
  });
}
// Several notes at once never cover each other: each lasts to the next at most.
function even(part, sel, written) {
  for (const n of part.notes.filter((x) => inside(x, sel))) {
    const t = tupletAt(part, n.start);
    const after = part.notes.find((x) => x.start > n.start + EPS);
    n.length = q(Math.min(t ? (written * t.m) / t.n : written, (after?.start ?? Infinity) - n.start));
  }
}
function slide(part, after, by) {
  const move = (x) => (x > after + EPS ? q(x + by) : x);
  for (const n of part.notes) n.start = move(n.start);
  for (const t of part.tuplets || []) t.start = move(t.start);
  for (const s of part.spans || []) [s.start, s.end] = [move(s.start), move(s.end)];
}
// Each value in what is picked times `by`, from where it starts: 2 is twice as slow.
export function scaled(score, sel, by) {
  if (!notesIn(score, sel).length) return null;
  const clipping = copied(score, sel);
  clipping.length = q(clipping.length * by);
  for (const part of clipping.parts) {
    part.clips = [];
    for (const x of [...part.notes, ...part.tuplets]) [x.start, x.length] = [q(x.start * by), q(x.length * by)];
    for (const s of part.spans) [s.start, s.end] = [q(s.start * by), q(s.end * by)];
  }
  if (clipping.parts.some((p) => p.notes.some((n) => n.length < 0.25 - EPS))) fail('That is shorter than a 64th.');
  return pasted(erased(score, plainSel(sel)).score, sel, { ...clipping, chords: [], texts: [] });
}
// The whole voice moved so that its first note starts at `start`, its recordings with it. Null where it can't go.
export function shiftVoice(score, p, start) {
  const [first] = score.parts[p].notes;
  if (!first || !(start >= 0)) return null;
  const by = q(start - first.start);
  try {
    return changed(score, null, (next) => {
      const part = next.parts[p];
      for (const n of part.notes) n.start = q(n.start + by);
      for (const t of part.tuplets || []) t.start = q(t.start + by);
      for (const s of part.spans || []) [s.start, s.end] = [q(s.start + by), q(s.end + by)];
      for (const c of part.clips) c.offset = q((c.offset || 0) + by);
    }).score;
  } catch {
    return null;
  }
}
// What is picked, starting at `start`. A voice's first note takes the whole voice and its recording along, unless `alone`.
// Any other stays between its neighbors: a note held into it is cut, and it lasts to the next at most.
export function movedTo(score, sel, start, alone = false) {
  if (lastOf(sel) > sel.p) fail('Copy and paste moves several voices.');
  const notes = notesIn(score, sel);
  if (!notes.length || Math.abs(start - notes[0].start) < EPS) return null;
  if (start < 0) fail('That would leave the song.');
  const by = q(start - notes[0].start);
  const all = score.parts[sel.p].notes;
  if (notes[0] === all[0] && !alone) {
    const next = shiftVoice(score, sel.p, start) ?? fail('That would leave the song.');
    return { score: next, sel: { ...plainSel(sel), from: q(sel.from + by), to: q(sel.to + by) } };
  }
  const before = all[all.indexOf(notes[0]) - 1];
  const after = all[all.indexOf(notes.at(-1)) + 1];
  if ((before && start <= before.start + EPS) || (after && notes.at(-1).start + by >= after.start - EPS))
    fail('That spot is taken. Move the note that starts there first.');
  return changed(score, sel, (next) => {
    const part = next.parts[sel.p],
      mine = notesIn(next, sel);
    if (before && end(before) > start) part.notes[all.indexOf(before)].length = q(start - before.start);
    for (const n of mine) n.start = q(n.start + by);
    const last = mine.at(-1);
    if (after) last.length = q(Math.min(last.length, after.start - last.start));
    return { p: sel.p, from: start, to: end(last) };
  });
}
// `n` equal notes in the time of what is picked: a quarter becomes a triplet of eighths, its note the first. On a tuplet: a
// plain value again.
export function tupled(score, sel, n) {
  const one = { ...plainSel(sel), last: sel.p };
  const [note] = notesIn(score, one),
    from = note?.start ?? sel.from,
    part = score.parts[sel.p];
  const old = tupletAt(part, from);
  if (old)
    return changed(score, one, (next) => {
      const p = next.parts[sel.p],
        mine = p.notes.filter((x) => inside(x, { from: old.start, to: old.start + old.length }));
      p.tuplets = p.tuplets.filter((t) => t.start !== old.start);
      carve(p, old.start, q(old.start + old.length), false);
      if (mine[0]) p.notes.push({ ...mine[0], start: old.start, length: old.length });
      return { p: sel.p, from: old.start, to: q(old.start + old.length) };
    });
  const length = note?.length ?? q(sel.to - sel.from),
    m = { 2: 3, 3: 2, 4: 3, 5: 4, 6: 4, 7: 4, 8: 6, 9: 8 }[n];
  if (!SIGNS.some(([s]) => Math.abs(s - length / m) < EPS))
    fail('A tuplet takes the time of one plain value, such as a quarter. Change the length first.');
  if (Math.floor(barOf(score, from)) !== barOf(score, from + length - EPS * 10)) fail('A tuplet stays in its measure.');
  return changed(score, one, (next) => {
    const p = next.parts[sel.p];
    (p.tuplets ??= []).push({ start: from, length, n, m });
    const [first] = notesIn(next, one);
    if (first) first.length = q(length / n);
    return { p: sel.p, from: q(from + length / n), to: q(from + (2 * length) / n) };
  });
}
// Held on: into the next note where that is the same pitch, else for `length` more.
export function tied(score, sel, length) {
  const found = notesIn(score, { ...sel, last: sel.p });
  if (!found.length) return null;
  const n = found.at(-1),
    { notes } = score.parts[sel.p],
    after = notes[notes.indexOf(n) + 1];
  const same = after && Math.abs(after.start - end(n)) < EPS && after.pitch === n.pitch;
  return changed(score, sel, (next) => {
    const part = next.parts[sel.p],
      mine = part.notes.find((x) => x.start === n.start);
    if (same) part.notes = part.notes.filter((x) => x.start !== after.start);
    const to = q(end(n) + (same ? after.length : length));
    part.notes = part.notes.filter((x) => x !== mine);
    carve(part, mine.start, to, true);
    part.notes.push({ ...mine, length: q(to - mine.start) });
    return { p: sel.p, from: mine.start, to };
  });
}
// The first picked note as two, the second struck anew at `at`.
function parted(score, sel, at, picked) {
  return changed(score, sel, (next) => {
    const part = next.parts[sel.p],
      [mine] = notesIn(next, { ...sel, last: sel.p }),
      to = end(mine),
      { word, verses, grace, dynamic, marks, ...rest } = copy(mine);
    mine.length = q(at - mine.start);
    part.notes.push({ ...rest, start: at, length: q(to - at), word: '' });
    return picked && { p: sel.p, from: at, to };
  });
}
// The note cut in two halves.
export function split(score, sel) {
  const [n] = notesIn(score, { ...sel, last: sel.p });
  if (!n || n.length <= 0.25) return null;
  return parted(score, sel, q(n.start + n.length / 2));
}
// The tie at a time taken out: two notes, the second one picked, so that taking that out too leaves the note shorter.
export function untied(score, sel, at = sel.tie) {
  const [n] = notesIn(score, { ...sel, last: sel.p });
  if (!n || !(at > n.start + EPS && at < end(n) - EPS)) return null;
  return parted(score, sel, at, true);
}

// ---- Writing, taking out

// Notes written from `sel.from` on, over what is there. In a tuplet their lengths are those on paper.
export function written(score, sel, notes) {
  if (!notes.length) return null;
  return changed(score, sel, (next) => {
    const part = next.parts[sel.p];
    for (const n of notes) {
      const start = q(sel.from + n.start),
        t = tupletAt(part, start);
      let length = t ? q((n.length * t.m) / t.n) : n.length;
      if (t) length = q(Math.min(length, t.start + t.length - start));
      carve(part, start, q(start + length), false);
      part.notes.push({ ...n, start, length, pitch: checked(n.pitch) });
    }
    return { p: sel.p, from: sel.from, to: Math.max(...part.notes.filter((n) => n.start < sel.from + end(notes.at(-1))).map(end)) };
  });
}
// Silence where there were notes. Whole measures lose their recordings there too, or Voices would still sing them.
export function erased(score, sel) {
  // A tie is a sign of its own to whoever picks it.
  if (sel.tie !== undefined) return untied(score, sel);
  const sung = sel.bars && voices(sel).some((p) => score.parts[p].clips.some((c) => slice(c, sel.from, sel.to)));
  if (!notesIn(score, sel).length && !sung && !sel.bars) return null;
  return changed(score, sel, (next) => {
    for (const p of voices(sel)) {
      const part = next.parts[p];
      if (sel.bars) {
        carve(part, sel.from, sel.to, true);
        silence(part, sel.from, sel.to);
      } else part.notes = part.notes.filter((n) => !inside(n, sel));
    }
  });
}

// ---- The clipboard

// A stretch as it can be pasted: each voice's notes, lines, tuplets and recordings, and with the top voice the chord symbols.
export function copied(score, sel) {
  const { from, to } = sel,
    within = (x) => x >= from - EPS && x < to - EPS;
  const parts = voices(sel).map((p) => {
    const part = score.parts[p];
    return {
      name: part.name,
      sound: part.sound,
      notes: part.notes
        .filter((n) => within(n.start))
        .map((n) => ({ ...copy(n), start: q(n.start - from), length: q(Math.min(end(n), to) - n.start) })),
      tuplets: (part.tuplets || [])
        .filter((t) => within(t.start) && t.start + t.length <= to + EPS)
        .map((t) => ({ ...t, start: q(t.start - from) })),
      spans: (part.spans || [])
        .filter((s) => within(s.start))
        .map((s) => ({ ...s, start: q(s.start - from), end: q(Math.min(s.end, to) - from) })),
      clips: part.clips.map((c) => slice(c, from, to)).filter(Boolean).map((c) => ({ ...c, at: w(c.at - from / 16) })),
    };
  });
  const over = (list) =>
    sel.p === 0 ? (list || []).filter((x) => within(x.at)).map((x) => ({ ...x, at: q(x.at - from) })) : [];
  return { length: q(to - from), bars: !!sel.bars, parts, chords: over(score.chords), texts: over(score.texts) };
}
// A clipping over what is there, from where the selection starts, `times` in a row. The song grows for it, voices too.
export function pasted(score, sel, clipping, times = 1) {
  if (!clipping?.parts?.length) return null;
  return changed(score, sel, (next) => {
    const { length } = clipping,
      from = sel.from,
      to = q(from + length * times);
    for (const [k, source] of clipping.parts.entries()) {
      const p = sel.p + k;
      if (p >= 12) fail('A song holds 12 voices at most.');
      if (!next.parts[p]) {
        next.parts.push({ clef: 'auto', name: source.name || 'Voice ' + (p + 1), clips: [], notes: [] });
        if (source.sound) next.parts[p].sound = source.sound;
      }
      const part = next.parts[p];
      carve(part, from, to, false);
      part.tuplets = (part.tuplets || []).filter((t) => t.start + t.length <= from + EPS || t.start >= to - EPS);
      part.spans = (part.spans || []).filter((s) => s.end <= from + EPS || s.start >= to - EPS);
      // Room for the recordings before they go in: they may not end past the song.
      if (source.clips.length) silence(part, from, to);
      for (let i = 0; i < times; i++) {
        const by = q(from + i * length);
        for (const n of source.notes) part.notes.push({ ...copy(n), start: q(n.start + by) });
        for (const t of source.tuplets) part.tuplets.push({ ...t, start: q(t.start + by) });
        for (const s of source.spans) part.spans.push({ ...s, start: q(s.start + by), end: q(s.end + by) });
        for (const c of source.clips) part.clips.push({ ...c, at: w(c.at + by / 16) });
      }
    }
    for (const f of ['chords', 'texts']) {
      if (!clipping[f]?.length) continue;
      next[f] = (next[f] || []).filter((x) => x.at < from - EPS || x.at >= to - EPS);
      for (let i = 0; i < times; i++) for (const x of clipping[f]) next[f].push({ ...x, at: q(x.at + from + i * length) });
    }
    while (total(next) < to - EPS) {
      if (next.bars >= BARS_MAX) fail('A song is 128 measures at most.');
      next.bars++;
    }
    return { p: sel.p, last: sel.p + clipping.parts.length - 1, from, to, ...(clipping.bars ? { bars: true } : {}) };
  });
}
// What is picked once more, right after itself.
export function repeated(score, sel, times = 1) {
  return pasted(score, { ...sel, from: sel.to }, copied(score, sel), times);
}

// ---- Measures

const shiftBars = (score, from, by) => {
  for (const f of ['sections', 'keys', 'meters', 'tempos', 'signs']) for (const x of score[f] || []) if (x.bar >= from) x.bar += by;
};
// `count` empty measures before measure `bar` (counted from 0), in every voice.
export function insertedBars(score, sel, bar, count = 1) {
  if (score.bars + count > BARS_MAX) fail('A song is 128 measures at most.');
  const p = sel?.p ?? 0;
  const { score: next } = changed(score, sel, (next) => {
    const line = starts(next)[bar];
    // The new ones are in the meter and key of the measure before them, and don't move where those change.
    const { beats, unit } = meterAt(next, Math.max(0, bar - 1));
    const by = (count * 16 * beats) / unit,
      late = meterAt(next, bar);
    shiftBars(next, bar, count);
    if (bar === 0) for (const f of ['keys', 'meters', 'tempos']) for (const x of next[f] || []) if (x.bar === count) x.bar = 0;
    if (bar && (late.beats !== beats || late.unit !== unit) && !(next.meters || []).some((m) => m.bar === bar + count))
      next.meters.push({ ...late, bar: bar + count });
    for (const part of next.parts) {
      part.notes = part.notes.map((n) =>
        n.start >= line - EPS ? { ...n, start: q(n.start + by) } : { ...n, length: q(Math.min(n.length, line - n.start)) },
      );
      for (const t of part.tuplets || []) if (t.start >= line - EPS) t.start = q(t.start + by);
      for (const s of part.spans || []) {
        if (s.start >= line - EPS) s.start = q(s.start + by);
        if (s.end > line + EPS) s.end = q(s.end + by);
      }
      part.clips = part.clips.flatMap((c) =>
        [slice(c, -Infinity, line), slice(c, line, Infinity)].filter(Boolean).map((x) => (x.at * 16 >= line - EPS ? { ...x, at: w(x.at + by / 16) } : x)),
      );
    }
    for (const f of ['chords', 'texts']) for (const x of next[f] || []) if (x.at >= line - EPS) x.at = q(x.at + by);
    next.bars += count;
  });
  return { score: next, sel: score.parts.length ? pickBars(next, p, sel ? lastOf(sel) : p, bar, bar + count - 1) : null };
}
// Measures `a` to `b` gone, with everything in them, in every voice: what follows closes up.
export function deletedBars(score, sel, [a, b] = barsOf(score, sel)) {
  const count = b - a + 1;
  if (count >= score.bars) {
    // A song keeps one measure: what is left of it is empty.
    const cleared = erased(score, { p: 0, last: score.parts.length - 1, from: 0, to: total(score), bars: true }).score;
    for (const f of ['keys', 'meters', 'tempos']) if (cleared[f]) cleared[f] = cleared[f].filter((x) => x.bar === 0);
    for (const f of ['signs', 'chords', 'texts', 'pickup']) delete cleared[f];
    Object.assign(cleared, { bars: 1, sections: [] });
    for (const part of cleared.parts) part.clips = [];
    return { score: tidy(cleared), sel: pickBars(cleared, sel?.p ?? 0, sel?.p ?? 0, 0) };
  }
  const { score: next } = changed(score, sel, (next) => {
    const from = starts(next)[a],
      to = starts(next)[b + 1],
      by = q(to - from);
    // What was said in them of the key, the meter and the tempo goes on after them.
    for (const [f, get] of [['keys', keyAt], ['meters', meterAt]]) {
      if (!next[f]?.length || b + 1 >= next.bars) continue;
      const now = get(next, b + 1);
      if (!next[f].some((x) => x.bar === b + 1)) next[f].push({ ...now, bar: b + 1 });
    }
    for (const f of ['sections', 'keys', 'meters', 'tempos', 'signs']) if (next[f]) next[f] = next[f].filter((x) => x.bar < a || x.bar > b);
    shiftBars(next, b + 1, -count);
    if (a === 0) delete next.pickup;
    for (const part of next.parts) {
      const back = (x) => (x >= to - EPS ? q(x - by) : Math.min(x, from));
      part.notes = part.notes
        .filter((n) => n.start < from - EPS || n.start >= to - EPS)
        .map((n) => (n.start >= to - EPS ? { ...n, start: q(n.start - by) } : { ...n, length: q(Math.min(n.length, from - n.start)) }));
      part.tuplets = (part.tuplets || []).filter((t) => t.start < from - EPS || t.start >= to - EPS).map((t) => ({ ...t, start: back(t.start) }));
      part.spans = (part.spans || []).map((s) => ({ ...s, start: back(s.start), end: back(s.end) })).filter((s) => s.end > s.start + EPS);
      part.clips = part.clips.flatMap((c) => {
        const later = slice(c, to, Infinity);
        return [slice(c, -Infinity, from), later && { ...later, at: w(later.at - by / 16) }].filter(Boolean);
      });
    }
    for (const f of ['chords', 'texts'])
      next[f] = (next[f] || []).filter((x) => x.at < from - EPS || x.at >= to - EPS).map((x) => (x.at >= to - EPS ? { ...x, at: q(x.at - by) } : x));
    next.bars -= count;
  });
  // Said twice over, it goes without saying.
  for (const [f, same] of [['keys', (x, y) => x.fifths === y.fifths], ['meters', (x, y) => x.beats === y.beats && x.unit === y.unit]])
    if (next[f]) next[f] = next[f].filter((x, i, list) => !i || !same(x, list[i - 1]));
  return { score: tidy(next), sel: score.parts.length ? pickBars(next, sel?.p ?? 0, sel ? lastOf(sel) : 0, Math.min(a, next.bars - 1)) : null };
}
// Measures `a` to `b` of every voice again, put in after them `times` over.
export function duplicatedBars(score, sel, [a, b] = barsOf(score, sel), times = 1) {
  const all = pickBars(score, 0, score.parts.length - 1, a, b),
    clipping = copied(score, all);
  const { score: roomy } = insertedBars(score, sel, b + 1, (b - a + 1) * times);
  const from = starts(roomy)[b + 1];
  return pasted(roomy, { p: 0, from, to: from }, clipping, times);
}
// The empty measures at the end gone.
export function trimmed(score, sel) {
  const last = Math.max(
    0,
    ...score.parts.flatMap((p) => [...p.notes.map(end), ...p.clips.map((c) => (c.at + c.bars) * 16)]),
    ...[...(score.chords || []), ...(score.texts || [])].map((x) => x.at + EPS * 10),
  );
  const keep = Math.max(1, last ? barOf(score, last - EPS * 10) + 1 : 1);
  return keep >= score.bars ? null : deletedBars(score, sel, [keep, score.bars - 1]);
}
// The meter from a measure on. Notes stay where they are in time, and the lines between them move.
export function setMeter(score, sel, bar, beats, unit) {
  if (!(beats >= 1 && beats <= 16) || ![2, 4, 8, 16].includes(unit)) fail('A meter is 1 to 16 halves, quarters, 8ths or 16ths.');
  const was = starts(score),
    now = meterAt(score, bar);
  if (now.beats === beats && now.unit === unit) return null;
  return changed(score, sel, (next) => {
    const later = (next.meters || []).find((m) => m.bar > bar);
    next.meters = (next.meters || []).filter((m) => m.bar !== bar);
    next.meters.push({ bar, beats, unit });
    if (bar === 0 && next.pickup >= (16 * beats) / unit) delete next.pickup;
    // As many measures as the time up to the next change of meter needs.
    const until = later ? later.bar : score.bars,
      time = was[until] - was[bar],
      size = (16 * beats) / unit;
    const count = Math.max(1, Math.ceil((bar === 0 && next.pickup ? time - next.pickup : time) / size - EPS) + (bar === 0 && next.pickup ? 1 : 0));
    const grown = count - (until - bar);
    if (score.bars + grown > BARS_MAX) fail('That would be more than 128 measures.');
    // What a measure says stays at its time.
    for (const f of ['sections', 'keys', 'tempos', 'signs', 'meters']) {
      const said = new Set();
      next[f] = (next[f] || [])
        .map((x) => {
          if (x.bar >= until) return { ...x, bar: x.bar + grown };
          if (x.bar <= bar) return x;
          return { ...x, bar: Math.min(bar + count - 1, bar + Math.round((was[x.bar] - was[bar]) / size)) };
        })
        .filter((x) => !said.has(x.bar) && said.add(x.bar));
    }
    next.bars = score.bars + grown;
    if (next.meters.length === 1 && beats === 4 && unit === 4 && bar === 0) next.meters = [];
    // A change in mid-song whose last measure isn't full moves what follows on to its line.
    const spare = q(starts(next)[bar + count] - was[until]);
    if (later && spare > EPS) moveFrom(next, was[until], spare);
    return sel && plainSel(sel);
  });
}
function moveFrom(score, from, by) {
  const move = (x) => (x >= from - EPS ? q(x + by) : x);
  for (const part of score.parts) {
    for (const x of [...part.notes, ...(part.tuplets || [])]) x.start = move(x.start);
    for (const s of part.spans || []) [s.start, s.end] = [move(s.start), move(s.end)];
    part.clips = part.clips.flatMap((c) =>
      [slice(c, -Infinity, from), slice(c, from, Infinity)].filter(Boolean).map((x) => ({ ...x, at: w(move(x.at * 16) / 16) })),
    );
  }
  for (const f of ['chords', 'texts']) for (const x of score[f] || []) x.at = move(x.at);
}
// The first measure cut to a way in of this length; 0 for a whole one. The music moves with its line.
export function setPickup(score, sel, length) {
  const { beats, unit } = meterAt(score, 0),
    full = (16 * beats) / unit,
    was = score.pickup || full;
  const now = length || full;
  if (now > full || now === was) return null;
  if (now < was) {
    const gone = q(was - now);
    // The end of the first measure stays: what is before the way in has to be silent.
    if (score.parts.some((p) => p.notes.some((n) => n.start < gone - EPS)))
      fail('There are notes before that. A way in this short starts after them.');
  }
  return changed(score, sel, (next) => {
    const by = q(now - was);
    for (const part of next.parts) {
      for (const x of [...part.notes, ...(part.tuplets || [])]) x.start = q(x.start + by);
      for (const s of part.spans || []) [s.start, s.end] = [Math.max(0, q(s.start + by)), q(s.end + by)];
      for (const c of part.clips) {
        // The recording keeps its place under the notes; the song starts sooner or later in it.
        if (c.at === 0) [c.bars, c.offset] = [w(c.bars + by / 16), q((c.offset || 0) + by)];
        else c.at = w(c.at + by / 16);
      }
      part.clips = part.clips.filter((c) => c.bars > EPS);
    }
    for (const f of ['chords', 'texts']) for (const x of next[f] || []) x.at = Math.max(0, q(x.at + by));
    if (length && length !== full) next.pickup = length;
    else delete next.pickup;
    return sel && { ...plainSel(sel), from: Math.max(0, q(sel.from + by)), to: q(sel.to + by) };
  });
}

// ---- What a measure says

function said(score, sel, field, bar, value) {
  return changed(score, sel, (next) => {
    next[field] = (next[field] || []).filter((x) => x.bar !== bar);
    if (value) next[field].push({ bar, ...value });
  });
}
export function setKey(score, sel, bar, fifths, minor = false) {
  const now = keyAt(score, bar);
  if (now.fifths === fifths && !!now.minor === minor) return null;
  const plain = bar === 0 && !fifths && !minor;
  return said(score, sel, 'keys', bar, plain ? null : { fifths, minor });
}
export function setTempo(score, sel, bar, bpm, text = '') {
  if (!bpm) return said(score, sel, 'tempos', bar, null);
  if (!(bpm >= 20 && bpm <= 300)) fail('A tempo is 20 to 300 beats a minute.');
  if (bpm !== score.bpm && score.parts.some((p) => p.clips.length))
    fail('A song with a recording keeps one tempo: the recording has its own.');
  return said(score, sel, 'tempos', bar, { bpm, ...(text ? { text } : {}) });
}
export function setSection(score, sel, bar, name) {
  return said(score, sel, 'sections', bar, name ? { name } : null);
}
// Repeats, endings, jumps and marks: `patch` over what the measure says already.
export function setSign(score, sel, bar, patch) {
  const next = { ...signAt(score, bar), ...patch };
  for (const [k, v] of Object.entries(next)) if (k === 'bar' || !v || v.length === 0) delete next[k];
  return said(score, sel, 'signs', bar, Object.keys(next).length ? next : null);
}
// Repeat signs around what is picked, or off again.
export function repeatedSigns(score, sel) {
  const [a, b] = barsOf(score, sel);
  const on = signAt(score, a).start && signAt(score, b).end;
  const first = setSign(score, sel, a, { start: !on });
  return setSign(first.score, sel, b, { end: on ? 0 : 2 });
}
// A chord symbol or a text at a time; none where `text` is empty.
function placed(field) {
  return (score, sel, time, text) =>
    changed(score, sel, (next) => {
      next[field] = (next[field] || []).filter((x) => Math.abs(x.at - time) > EPS);
      if (text) next[field].push({ at: q(time), text: text.slice(0, 96) });
    });
}
export const setChord = placed('chords');
export const setText = placed('texts');
export const chordAt = (score, time) => (score.chords || []).find((c) => Math.abs(c.at - time) < EPS)?.text ?? '';
export const textAt = (score, time) => (score.texts || []).find((c) => Math.abs(c.at - time) < EPS)?.text ?? '';

// ---- What a note says

// A mark on every note picked, or off all of them where all have it.
export function marked(score, sel, mark) {
  const found = notesIn(score, sel);
  const on = found.length > 0 && found.every((n) => n.marks?.includes(mark));
  return eachNote(score, sel, (n) => {
    n.marks = (n.marks || []).filter((m) => m !== mark);
    if (!on) n.marks.push(mark);
    drop(n, 'marks');
  });
}
// How loud it goes from the first note picked on.
export function loud(score, sel, dynamic) {
  const [first] = notesIn(score, sel);
  if (!first) return null;
  const off = first.dynamic === dynamic || !dynamic;
  return changed(score, sel, (next) => {
    for (const p of voices(sel)) {
      const n = next.parts[p].notes.find((x) => inside(x, sel));
      if (n) n.dynamic = off ? '' : dynamic;
      if (n) drop(n, 'dynamic');
    }
  });
}
// A slur, hairpin or octave line over what is picked, or off again. A slur from one note goes to the next.
export function lined(score, sel, kind) {
  if (!notesIn(score, sel).length) return null;
  return changed(score, sel, (next) => {
    for (const p of voices(sel)) {
      const part = next.parts[p],
        mine = part.notes.filter((n) => inside(n, sel));
      if (!mine.length) continue;
      let last = mine.at(-1);
      if (mine.length === 1 && kind !== '8va' && kind !== '8vb') last = part.notes[part.notes.indexOf(last) + 1] ?? last;
      if (kind === 'slur' && last === mine[0]) fail('A slur needs a note to go to.');
      const [from, to] = [mine[0].start, end(last)];
      const over = (s) => s.start < to - EPS && s.end > from + EPS;
      const same = (part.spans || []).some((s) => s.kind === kind && s.start === from && s.end === to);
      const rival = { crescendo: 'diminuendo', diminuendo: 'crescendo', '8va': '8vb', '8vb': '8va' }[kind];
      part.spans = (part.spans || []).filter((s) => !(over(s) && (s.kind === kind || s.kind === rival)));
      if (!same) part.spans.push({ kind, start: from, end: to });
    }
  });
}
// A grace note a step above, or none again.
export function graced(score, sel) {
  return eachNote(score, { ...sel, last: sel.p }, (n, next) => {
    const fifths = fifthsAt(next, n);
    n.grace = n.grace?.length ? [] : [pitchOn(stepOf(n.pitch, fifths, n.spell) + 1, fifths)];
    drop(n, 'grace');
  });
}
export function flipped(score, sel) {
  return eachNote(score, sel, (n) => {
    n.stem = n.stem === 'up' ? 'down' : n.stem === 'down' ? '' : 'up';
    drop(n, 'stem');
  });
}
export const wordOf = (n, verse = 1) => (verse === 1 ? n.word : (n.verses?.[verse - 2] ?? '')) || '';
export function worded(score, sel, word, verse = 1) {
  const [note] = notesIn(score, sel);
  if (!note || wordOf(note, verse) === word) return null;
  return changed(score, sel, (next) => {
    const [n] = notesIn(next, sel);
    if (verse === 1) n.word = word;
    else {
      n.verses = Array.from({ length: Math.max(verse - 1, n.verses?.length ?? 0) }, (_, i) => n.verses?.[i] ?? '');
      n.verses[verse - 2] = word;
      while (n.verses.length && !n.verses.at(-1)) n.verses.pop();
      drop(n, 'verses');
    }
  });
}
// Every mark, line, dynamic and grace note off what is picked: the notes and words stay.
export function plain(score, sel) {
  return notesIn(score, sel).length
    ? changed(score, sel, (next) => {
        for (const n of notesIn(next, sel)) for (const f of ['marks', 'dynamic', 'grace', 'stem', 'spell']) delete n[f];
        for (const p of voices(sel)) {
          const part = next.parts[p];
          part.spans = (part.spans || []).filter((s) => s.end <= sel.from + EPS || s.start >= sel.to - EPS);
        }
      })
    : null;
}

// ---- Voices and the whole song

export function addedVoice(score, sel, part = {}) {
  if (score.parts.length >= 12) fail('A song holds 12 voices at most.');
  const next = copy(score);
  next.parts.push({ clef: 'auto', name: 'Voice ' + (score.parts.length + 1), clips: [], notes: [], ...part });
  return { score: next, sel: pickBars(next, next.parts.length - 1, next.parts.length - 1, 0) };
}
export function duplicatedVoice(score, sel) {
  if (score.parts.length >= 12) fail('A song holds 12 voices at most.');
  const next = copy(score),
    part = copy(next.parts[sel.p]);
  part.name = (part.name + ' copy').slice(0, 96);
  next.parts.splice(sel.p + 1, 0, part);
  return { score: next, sel: { ...sel, p: sel.p + 1, last: sel.p + 1 } };
}
export function movedVoice(score, sel, by) {
  const to = sel.p + by;
  if (to < 0 || to >= score.parts.length) return null;
  const next = copy(score);
  next.parts.splice(to, 0, ...next.parts.splice(sel.p, 1));
  return { score: next, sel: { ...sel, p: to, last: to } };
}
export function removedVoice(score, sel) {
  const next = copy(score);
  next.parts.splice(sel.p, 1);
  return { score: next, sel: null };
}
const shiftName = (text, by, flats) =>
  text.replace(/(^|\/)([A-G])([#b♯♭]?)/g, (_, lead, letter, sign) => {
    const pitch = STEPS[LETTERS.indexOf(letter)] + ({ '#': 1, '♯': 1, b: -1, '♭': -1 }[sign] ?? 0) + by;
    return lead + (flats ? FLATS : NAMES)[((pitch % 12) + 12) % 12].replace('♯', '#').replace('♭', 'b');
  });
// Everything written, its keys and chord symbols too, `semitones` higher. Recordings stay as they were sung.
export function transposedSong(score, sel, semitones) {
  if (!semitones) return null;
  const all = { p: 0, last: score.parts.length - 1, from: 0, to: total(score) };
  return changed(score, sel, (next) => {
    const turn = (fifths) => {
      const to = (((fifths + 7 * semitones + 6) % 12) + 12) % 12;
      return to - 6 === -6 && fifths >= 0 ? 6 : to - 6;
    };
    next.keys = next.keys?.length ? next.keys : [{ bar: 0, fifths: 0, minor: false }];
    for (const k of next.keys) k.fifths = turn(k.fifths);
    for (const n of notesIn(next, all)) {
      n.pitch = checked(n.pitch + semitones);
      for (const f of ['chord', 'grace']) if (n[f]) n[f] = n[f].map((x) => checked(x + semitones));
      delete n.spell;
    }
    for (const c of next.chords || []) c.text = shiftName(c.text, semitones, keyAt(next, barOf(next, c.at)).fifths < 0);
    if (next.keys.length === 1 && !next.keys[0].fifths && !next.keys[0].minor) next.keys = [];
  });
}

// The bars as they are heard: repeats, endings and jumps followed. The engine's `order` says the same.
export function order(score) {
  const signs = new Map((score.signs || []).map((s) => [s.bar, s]));
  const bars = [...signs.keys()].sort((a, b) => a - b);
  const endings = (bar) => {
    const lo = Math.max(0, ...bars.filter((b) => signs.get(b).start && b <= bar)),
      hi = Math.min(score.bars, ...bars.filter((b) => signs.get(b).start && b > bar));
    return bars.filter((b) => b >= lo && b < hi).flatMap((b) => signs.get(b).volta || []);
  };
  const found = [];
  let [bar, back, time, jumped, toCoda] = [0, 0, 1, false, false];
  while (bar < score.bars && found.length < 4 * BARS_MAX) {
    const s = signs.get(bar) || {};
    if (s.start && bar !== back) [back, time] = [bar, 1];
    // After a jump everything goes once, by its last ending.
    const now = jumped ? Math.max(1, ...endings(bar)) : time;
    if (s.volta?.length && !s.volta.includes(now)) {
      bar++;
      continue;
    }
    found.push(bar);
    if (jumped && s.mark === 'fine') break;
    if (jumped && toCoda && s.mark === 'to coda') {
      bar = bars.find((b) => signs.get(b).mark === 'coda' && b > bar) ?? score.bars;
      continue;
    }
    if (s.end && !jumped) {
      if (time < Math.max(s.end, ...endings(bar))) {
        [bar, time] = [back, time + 1];
        continue;
      }
      [back, time] = [bar + 1, 1];
    }
    if (s.jump && !jumped) {
      [jumped, toCoda] = [true, s.jump.includes('Coda')];
      bar = s.jump.startsWith('D.S') ? (bars.find((b) => signs.get(b).mark === 'segno') ?? 0) : 0;
      continue;
    }
    bar++;
  }
  return found;
}
