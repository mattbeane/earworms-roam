// Reading times and pitches off the engraving. Printed note spacing isn't linear: where a beat is comes from the notes and rests
// that were drawn, and what lies between two of them is spread evenly.
import { pitchOn, q, stepOf } from './edit.js';

const clamp = (lo, x, hi) => Math.max(lo, Math.min(hi, x));
// The diatonic step of each clef's bottom line, C-1 as 0: E4, F3, D3, G2.
const bottom = { treble: 37, alto: 31, tenor: 29, bass: 25 };

export const staffPitch = (clef, steps, fifths = 0) => clamp(24, pitchOn(bottom[clef] + steps, fifths), 96);
export const staffStep = (pitch, clef, fifths = 0, spell = '') => stepOf(pitch, fifths, spell) - bottom[clef];

// Where a note can go: only the moved or written one can shrink, when the next one is in the way.
export function place(notes, index, start, length, total) {
  if (!(start >= 0) || start >= total) return null;
  let end = total;
  let at = 0;
  for (const [i, n] of notes.entries()) {
    if (i === index) continue;
    if (n.start > start) {
      end = n.start;
      break;
    }
    if (q(n.start + n.length) > start) return null;
    at++;
  }
  return { start, length: q(Math.min(length, end - start)), at };
}

// The x of a time between those known, `anchors` as [time, x] in order.
export function between(anchors, time) {
  const i = anchors.findIndex(([t]) => t >= time - 1e-6);
  if (i <= 0) return anchors[Math.max(0, i < 0 ? anchors.length - 1 : 0)][1];
  const [[a, left], [b, right]] = [anchors[i - 1], anchors[i]];
  return left + ((time - a) / (b - a)) * (right - left);
}
export const closest = (times, xAt, x) => times.reduce((best, t) => (Math.abs(xAt(t) - x) < Math.abs(xAt(best) - x) ? t : best));

// A note dragged by `dx`: the nearest place, and at least the next one for a clear nudge.
export function shifted(times, xAt, start, dx) {
  const to = closest(times, xAt, xAt(start) + dx);
  if (to !== start || Math.abs(dx) < 12) return to;
  const i = times.indexOf(start) + Math.sign(dx);
  return times[clamp(0, i, times.length - 1)];
}

export function geometry(staff, fifths = 0) {
  const lines = [...staff.querySelectorAll(':scope > path')].slice(0, 5).map((v) => v.getBoundingClientRect());
  const gap = (lines[4].top - lines[0].top) / 4;
  const from = +staff.dataset.from,
    size = +staff.dataset.size,
    to = q(from + size);
  const known = new Map();
  // Use the same time columns for every part, even a blank staff under a busy melody.
  for (const e of staff.closest('.measure').querySelectorAll('[data-start]')) {
    const t = +e.dataset.start;
    // A rest as long as the bar is drawn in its middle, wherever it starts.
    if (e.classList.contains('rest') && +e.dataset.length >= size) continue;
    if (known.has(t) && e.classList.contains('rest')) continue;
    const shape = e.querySelector('.notehead') || e.querySelector('use') || e;
    const r = shape.getBoundingClientRect();
    known.set(t, r.left + r.width / 2);
  }
  if (!known.has(from)) known.set(from, Math.min(lines[4].left + 2 * gap, ...known.values()));
  known.set(to, lines[4].right - gap);
  const anchors = [...known].sort((a, b) => a[0] - b[0]);
  const { clef } = staff.dataset;
  return {
    x: (time) => between(anchors, time),
    from,
    size,
    to,
    bar: +staff.dataset.bar,
    left: lines[4].left,
    right: lines[4].right,
    clef,
    gap,
    center: lines[2].top,
    top: lines[0].top,
    base: lines[4].top,
    pitchAt: (y) => staffPitch(clef, Math.round(((lines[4].top - y) * 2) / gap), fifths),
    yAt: (pitch, spell) => lines[4].top - (staffStep(pitch, clef, fifths, spell) * gap) / 2,
  };
}
// The times of a bar a note may start on: every `grid`, and in a tuplet its own.
export function slots({ from, to }, grid, tuplets = []) {
  const inside = tuplets.filter((t) => t.start < to && t.start + t.length > from);
  const found = [];
  for (let t = from; t < to - 1e-6; t = q(t + grid)) if (!inside.some((u) => t > u.start + 1e-6 && t < u.start + u.length - 1e-6)) found.push(t);
  for (const u of inside) for (let k = 0; k < u.n; k++) found.push(q(u.start + (k * u.length) / u.n));
  return [...new Set(found)].sort((a, b) => a - b);
}
