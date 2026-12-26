// Pitch names, places in the song and edits: pure functions over the engine's score. An op that would break the engine's
// rules (one note at a time, C1 to C7, inside the song) is refused in words a musician or an agent can act on.

import {
	BAR,
	BARS_MAX,
	type Clip,
	type NewNote,
	type Note,
	type Op,
	type Part,
	PITCH_MAX,
	PITCH_MIN,
	type Score,
	VOICES_MAX,
} from "./contract.ts";

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const STEPS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** An edit the song can't take, and why. */
export class EditRefused extends Error {}

/** MIDI number `pitch` as a name: 60 is `C4`. The engine spells with sharps, so this does too. */
export function pitchName(pitch: number): string {
	return `${NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
}

/** The MIDI number of a name such as `F#3`, `Bb2` or `C♯4`. */
export function pitchOf(name: string): number {
	const match = /^([A-Ga-g])([#♯b♭]{0,2})(-?\d)$/.exec(name.trim());
	if (match === null) throw new EditRefused(`"${name}" is no pitch. Use a name and an octave, such as F#3 or Bb2.`);
	const [, step = "", accidentals = "", octave = ""] = match;
	let pitch = (Number(octave) + 1) * 12 + STEPS[step.toUpperCase()]!;
	for (const sign of accidentals) pitch += sign === "#" || sign === "♯" ? 1 : -1;
	return pitch;
}

/** Sixteenth `start` of the song as musicians count it: 0 is `1.1`, 39 is `3.2a`. */
export function placeName(start: number): string {
	const at = start % BAR;
	return `${Math.floor(start / BAR) + 1}.${Math.floor(at / 4) + 1}${["", "e", "&", "a"][at % 4]}`;
}

/** The lengths one note sign can show, longest first: a whole note dotted, down to a sixteenth. */
const SIGNS: readonly (readonly [number, string])[] = [
	[24, "dotted whole"],
	[16, "whole"],
	[12, "dotted half"],
	[8, "half"],
	[6, "dotted quarter"],
	[4, "quarter"],
	[3, "dotted 8th"],
	[2, "8th"],
	[1, "16th"],
];

/** A length as musicians say it, tied where no single sign has it: 6 is `dotted quarter`, 5 `quarter + 16th`. */
export function lengthName(length: number): string {
	const said: string[] = [];
	for (let left = length; left > 0; ) {
		const [size, name] = SIGNS.find(([each]) => each <= left)!;
		said.push(name);
		left -= size;
	}
	return said.join(" + ");
}

/** A note in one line, as the agent reads it: `3.2& (6) F#4 x4 couch`. */
export function noteLine({ start, pitch, length, word }: Note): string {
	return `${placeName(start)} (${start % BAR}) ${pitchName(pitch)} x${length}${word === "" ? "" : ` ${word}`}`;
}

/** `score` with `ops` applied in order; `score` itself stays as it was. */
export function edited(score: Score, ops: readonly Op[]): Score {
	const next: Score = structuredClone(score);
	for (const op of ops) apply(next, op);
	for (const part of next.parts) checkPart(part, next.bars);
	return next;
}

function apply(score: Score, op: Op): void {
	switch (op.op) {
		case "set_title":
			score.title = op.title;
			return;
		case "set_tempo":
			// As the engine's page: a take is audio at the tempo it was sung in.
			if (op.bpm !== score.bpm && score.parts.some(({ clips }) => clips.length > 0)) {
				throw new EditRefused("The tempo is locked while a recording is in the song.");
			}
			score.bpm = op.bpm;
			return;
		case "add_voice":
			if (score.parts.length >= VOICES_MAX) throw new EditRefused(`A song holds ${VOICES_MAX} voices at most.`);
			score.parts.push({ clef: op.clef ?? "auto", name: op.name, clips: [], notes: op.notes.map(noteOf) });
			return;
		case "move_voice":
			moveVoice(score, voiceAt(score, op.voice), startOf(op.to));
			return;
		case "remove_voice":
			voiceAt(score, op.voice);
			score.parts.splice(op.voice - 1, 1);
			return;
		case "rename_voice":
			voiceAt(score, op.voice).name = op.name;
			return;
		case "set_clef":
			voiceAt(score, op.voice).clef = op.clef;
			return;
		case "set_notes": {
			const part = voiceAt(score, op.voice);
			const [from, to] = span(score, op.from_bar, op.to_bar);
			const inside = ({ start }: Note) => start >= from && start < to;
			const notes = op.notes.map(noteOf);
			if (!notes.every(inside)) {
				throw new EditRefused(`Every new note has to start in bars ${op.from_bar} to ${op.to_bar}.`);
			}
			part.notes = [...part.notes.filter((note) => !inside(note)), ...notes];
			return;
		}
		case "set_lyrics": {
			const { notes, name } = voiceAt(score, op.voice);
			const from = ((op.from_bar ?? 1) - 1) * BAR;
			const sung = notes.filter(({ start }) => start >= from);
			if (op.words.length > sung.length) {
				throw new EditRefused(
					`${name} has ${sung.length} notes there, and there are ${op.words.length} syllables.`,
				);
			}
			op.words.forEach((word, i) => {
				sung[i]!.word = word;
			});
			return;
		}
		case "add_notes":
			voiceAt(score, op.voice).notes.push(...op.notes.map(noteOf));
			return;
		case "write_notes": {
			const part = voiceAt(score, op.voice);
			for (const note of op.notes.map(noteOf)) {
				carve(part, note.start, note.start + note.length, false);
				part.notes.push(note);
			}
			fit(score, part);
			return;
		}
		case "set_length":
			setLength(score, voiceAt(score, op.voice), startOf(op), op.length, op.push ?? false);
			return;
		case "remove_note": {
			const part = voiceAt(score, op.voice);
			const gone = noteAt(part, startOf(op));
			part.notes = part.notes.filter((note) => note !== gone);
			return;
		}
		case "change_note": {
			const note = noteAt(voiceAt(score, op.voice), startOf(op));
			if (op.pitch !== undefined) note.pitch = pitchOf(op.pitch);
			if (op.to !== undefined) note.start = startOf(op.to);
			if (op.length !== undefined) note.length = op.length;
			if (op.word !== undefined) note.word = op.word;
			return;
		}
		case "transpose": {
			const [from, to] = span(score, op.from_bar ?? 1, op.to_bar ?? score.bars);
			for (const note of voiceAt(score, op.voice).notes) {
				if (note.start >= from && note.start < to) note.pitch += op.semitones;
			}
			return;
		}
		case "add_bars":
			open(score, before(score, op.before), op.count);
			return;
		case "remove_bars":
			close(score, op.from_bar - 1, op.count);
			return;
		case "copy_bars":
			copy(score, op.from_bar - 1, op.count, before(score, op.before), op.times ?? 1);
			return;
		case "set_section": {
			if (op.bar > score.bars) throw new EditRefused(`There is no bar ${op.bar}: the song has ${score.bars}.`);
			const others = score.sections.filter(({ bar }) => bar !== op.bar - 1);
			score.sections = (op.name === "" ? others : [...others, { name: op.name, bar: op.bar - 1 }]).sort(
				(a, b) => a.bar - b.bar,
			);
			return;
		}
	}
}

/** The bar (from 0) new bars go in before; the end when none is named. */
function before(score: Score, bar: number | undefined): number {
	if (bar === undefined) return score.bars;
	if (bar > score.bars + 1) throw new EditRefused(`There is no bar ${bar}: the song has ${score.bars}.`);
	return bar - 1;
}

/** Moves `part` so that its first note starts at `start`, its recordings with it; the song grows if it has to. */
function moveVoice(score: Score, part: Part, start: number): void {
	const [first] = part.notes;
	if (first === undefined) throw new EditRefused(`${part.name} has no notes to move.`);
	const by = start - first.start;
	for (const note of part.notes) note.start += by;
	for (const clip of part.clips) clip.offset += by;
	fit(score, part);
}

/** Lengthens the song until `part` is all inside. A recording of it that ran to the end of the song still does. */
function fit(score: Score, part: Part): void {
	const bars = Math.max(score.bars, ...part.notes.map((note) => Math.ceil((note.start + note.length) / BAR)));
	if (bars > BARS_MAX) throw new EditRefused(`A song is ${BARS_MAX} bars at most.`);
	for (const clip of part.clips) if (clip.at + clip.bars === score.bars) clip.bars += bars - score.bars;
	score.bars = bars;
}

/** Clears `from` to `to` in a voice. A note held into it is cut; one that ends after it goes, or with `tails` starts at `to`. */
function carve(part: Part, from: number, to: number, tails: boolean): void {
	part.notes = part.notes.flatMap((note) => {
		const end = note.start + note.length;
		if (end <= from || note.start >= to) return [note];
		if (note.start < from) return [{ ...note, length: from - note.start }];
		return tails && end > to ? [{ ...note, start: to, length: end - to }] : [];
	});
}

/** What `set_length` says, of the note or the rest at `start`. */
function setLength(score: Score, part: Part, start: number, length: number, push: boolean): void {
	const end = start + length;
	const note = part.notes.find((each) => each.start === start);
	const later = part.notes.filter((each) => each.start > start).sort((a, b) => a.start - b.start);
	if (note === undefined) {
		const [next] = later;
		if (next === undefined) throw new EditRefused("Nothing comes after this rest, so it lasts to the end.");
		if (part.notes.some((each) => each.start < start && each.start + each.length > start)) {
			throw new EditRefused(`${part.name} is still holding a note at ${placeName(start)}.`);
		}
		const by = end - next.start;
		if (push) for (const each of later) each.start += by;
		else if (end > next.start) carve(part, start, end, true);
		else {
			next.length -= by;
			next.start = end;
		}
	} else {
		const by = length - note.length;
		if (push) for (const each of later) each.start += by;
		else {
			part.notes = part.notes.filter((each) => each !== note);
			carve(part, start, end, true);
			part.notes.push(note);
		}
		note.length = length;
	}
	fit(score, part);
}

/** Makes room: `count` empty bars before bar `at`. A note held over that barline is cut there, a recording split. */
function open(score: Score, at: number, count: number): void {
	if (score.bars + count > BARS_MAX) throw new EditRefused(`A song is ${BARS_MAX} bars at most.`);
	const line = at * BAR;
	for (const part of score.parts) {
		for (const note of part.notes) {
			if (note.start >= line) note.start += count * BAR;
			else note.length = Math.min(note.length, line - note.start);
		}
		part.clips = part.clips.flatMap((clip) => {
			const [left, right] = split(clip, at);
			return [...left, ...right.map((later) => ({ ...later, at: later.at + count }))];
		});
	}
	score.sections = score.sections.map((section) =>
		section.bar >= at ? { ...section, bar: section.bar + count } : section,
	);
	score.bars += count;
}

/** Takes out bars `from` (from 0) to `from + count`, with everything that starts in them. */
function close(score: Score, from: number, count: number): void {
	if (from + count > score.bars) throw new EditRefused(`The song has ${score.bars} bars.`);
	if (count === score.bars) throw new EditRefused("A song keeps one bar at least.");
	const [start, end] = [from * BAR, (from + count) * BAR];
	for (const part of score.parts) {
		part.notes = part.notes
			.filter((note) => note.start < start || note.start >= end)
			.map((note) =>
				note.start >= end
					? { ...note, start: note.start - count * BAR }
					: { ...note, length: Math.min(note.length, start - note.start) },
			);
		part.clips = part.clips.flatMap((clip) => {
			const [left, rest] = split(clip, from);
			return [
				...left,
				...rest
					.flatMap((later) => split(later, from + count)[1])
					.map((later) => ({ ...later, at: later.at - count })),
			];
		});
	}
	score.sections = score.sections
		.filter(({ bar }) => bar < from || bar >= from + count)
		.map((section) => (section.bar >= from ? { ...section, bar: section.bar - count } : section));
	score.bars -= count;
}

/** Puts `times` copies of `count` bars from bar `from` in before bar `to`: notes, words and recordings. */
function copy(score: Score, from: number, count: number, to: number, times: number): void {
	if (from + count > score.bars) throw new EditRefused(`The song has ${score.bars} bars.`);
	const [start, end] = [from * BAR, (from + count) * BAR];
	const copied = score.parts.map((part) => ({
		notes: part.notes
			.filter((note) => note.start >= start && note.start < end)
			.map((note) => ({ ...note, start: note.start - start, length: Math.min(note.length, end - note.start) })),
		clips: part.clips
			.flatMap((clip) => split(clip, from)[1])
			.flatMap((clip) => split(clip, from + count)[0])
			.map((clip) => ({ ...clip, at: clip.at - from })),
	}));
	open(score, to, count * times);
	score.parts.forEach((part, i) => {
		for (let time = 0; time < times; time++) {
			const bar = to + time * count;
			part.notes.push(...copied[i]!.notes.map((note) => ({ ...note, start: note.start + bar * BAR })));
			part.clips.push(...copied[i]!.clips.map((clip) => ({ ...clip, at: clip.at + bar })));
		}
		part.notes.sort((a, b) => a.start - b.start);
		part.clips.sort((a, b) => a.at - b.at);
	});
}

/** What of `clip` is heard before bar `bar`, and what from it on. */
function split(clip: Clip, bar: number): [Clip[], Clip[]] {
	const first = Math.max(0, Math.min(clip.bars, bar - clip.at));
	return [
		first === 0 ? [] : [{ ...clip, bars: first }],
		first === clip.bars ? [] : [{ ...clip, at: clip.at + first, start: clip.start + first, bars: clip.bars - first }],
	];
}

function span(score: Score, first: number, last: number): [number, number] {
	if (last < first || last > score.bars) {
		throw new EditRefused(`Bars ${first} to ${last} aren't in the song: it has ${score.bars}.`);
	}
	return [(first - 1) * BAR, last * BAR];
}

function startOf({ bar, at }: { readonly bar: number; readonly at: number }): number {
	return (bar - 1) * BAR + at;
}

function noteOf(note: NewNote): Note {
	return { pitch: pitchOf(note.pitch), start: startOf(note), length: note.length, word: note.word ?? "" };
}

function voiceAt(score: Score, voice: number): Part {
	const part = score.parts[voice - 1];
	if (part === undefined) throw new EditRefused(`There is no voice ${voice}: the song has ${score.parts.length}.`);
	return part;
}

function noteAt(part: Part, start: number): Note {
	const note = part.notes.find((each) => each.start === start);
	if (note !== undefined) return note;
	const bar = Math.floor(start / BAR);
	const near = part.notes.filter((each) => Math.floor(each.start / BAR) === bar).map((each) => placeName(each.start));
	throw new EditRefused(
		`No note of ${part.name} starts at ${placeName(start)}. In that bar its notes start at ${near.join(", ") || "none"}.`,
	);
}

/** Puts a voice's notes in order and refuses what the engine would. */
function checkPart(part: Part, bars: number): void {
	part.notes.sort((a, b) => a.start - b.start);
	let end = 0;
	let last: Note | undefined;
	for (const note of part.notes) {
		const where = `${part.name} at ${placeName(note.start)}`;
		if (note.pitch < PITCH_MIN || note.pitch > PITCH_MAX) throw new EditRefused(`${where}: the range is C1 to C7.`);
		if (note.start + note.length > BAR * bars) {
			throw new EditRefused(`${where}: the note runs past the end of the song. Add bars first.`);
		}
		if (note.start < end) {
			throw new EditRefused(
				`${where}: the note at ${placeName(last!.start)} is still sounding. Shorten it, or use another voice.`,
			);
		}
		end = note.start + note.length;
		last = note;
	}
}
