// Pitch names, places in the song and the agent's edits: pure functions over the engine's score, most of them Earworms' own
// (`engine/edit.js`). An op that would break the engine's rules is refused in words a musician or an agent can act on.

import {
	BAR,
	BARS_MAX,
	type NewNote,
	type Note,
	type Op,
	type Part,
	PITCH_MAX,
	PITCH_MIN,
	type Score,
	VOICES_MAX,
} from "./contract.ts";
import * as E from "./engine/edit.js";

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const STEPS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** An edit the song can't take, and why. */
export class EditRefused extends Error {}

/** MIDI number `pitch` as a name: 60 is `C4`, spelled with sharps, or as `key` (sharps, or flats below 0) has it. */
export function pitchName(pitch: number, key = 0, spell = ""): string {
	if (key === 0 && spell === "") return `${NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
	return E.name(pitch, key, spell).replace("♯", "#").replace("♭", "b");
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

const tidy = (x: number) => String(Math.round(x * 10_000) / 10_000);

/** Time `start` of the song as musicians count it: in 4/4, 0 is `1.1` and 39 `3.2a`. */
export function placeName(score: Score, start: number): string {
	const bar = E.barOf(score, start);
	const into = E.q(start - E.starts(score)[bar]!);
	const one = BAR / E.meterAt(score, bar).unit;
	const beat = Math.floor(into / one + 1e-6);
	const rest = (into - beat * one) / one;
	const said = ["", "e", "&", "a"][rest * 4] ?? `+${tidy(rest * one)}`;
	return `${bar + 1}.${beat + 1}${said}`;
}

/** A note in one line, as the agent reads it: `3.2& (6) F#4 x4 couch`. */
export function noteLine(score: Score, note: Note): string {
	const { start, pitch, length, word, chord = [], grace = [], marks = [], dynamic = "", spell = "" } = note;
	const bar = E.barOf(score, start);
	const { fifths } = E.keyAt(score, bar);
	const said = [pitch, ...chord].map((each) => pitchName(each, fifths, spell)).join("+");
	const more = [
		...(grace.length > 0 ? [`grace ${grace.map((each) => pitchName(each, fifths)).join(" ")}`] : []),
		...marks,
		...(dynamic === "" ? [] : [dynamic]),
	];
	return (
		`${placeName(score, start)} (${tidy(start - E.starts(score)[bar]!)}) ${said} x${tidy(length)}` +
		`${word === "" ? "" : ` ${word}`}${more.length === 0 ? "" : ` [${more.join(", ")}]`}`
	);
}

/** `score` with `ops` applied in order; `score` itself stays as it was. */
export function edited(score: Score, ops: readonly Op[]): Score {
	let next: Score = structuredClone(score);
	for (const op of ops) {
		try {
			next = apply(next, op);
		} catch (error) {
			// Earworms' own library refuses in words too, as a plain error.
			if (error instanceof Error && error.constructor === Error) throw new EditRefused(error.message);
			throw error;
		}
	}
	for (const part of next.parts) checkPart(next, part);
	return next;
}

/** `score` with `op`: a new one, or `score` itself, changed. */
function apply(score: Score, op: Op): Score {
	const at = (place: { readonly bar: number; readonly at: number }) => startOf(score, place);
	const made = (answer: E.Made | null) => answer?.score ?? score;
	switch (op.op) {
		case "set_title":
			score.title = op.title;
			return score;
		case "set_tempo":
			// As the engine's page: a take is audio at the tempo it was sung in.
			if (op.bpm !== score.bpm && score.parts.some(({ clips }) => clips.length > 0)) {
				throw new EditRefused("The tempo is locked while a recording is in the song.");
			}
			score.bpm = op.bpm;
			return score;
		case "add_voice":
			if (score.parts.length >= VOICES_MAX) throw new EditRefused(`A song holds ${VOICES_MAX} voices at most.`);
			score.parts.push({
				clef: op.clef ?? "auto",
				name: op.name,
				clips: [],
				notes: op.notes.map((n) => noteOf(score, n)),
			});
			return score;
		case "remove_voice":
			voiceAt(score, op.voice);
			score.parts.splice(op.voice - 1, 1);
			return score;
		case "move_voice": {
			const { notes, name } = voiceAt(score, op.voice);
			if (notes.length === 0) throw new EditRefused(`${name} has no notes to move.`);
			const next = E.shiftVoice(score, op.voice - 1, at(op.to));
			if (next === null) throw new EditRefused(`A song is ${BARS_MAX} bars at most.`);
			return next;
		}
		case "rename_voice":
			voiceAt(score, op.voice).name = op.name;
			return score;
		case "set_clef":
			voiceAt(score, op.voice).clef = op.clef;
			return score;
		case "set_sound": {
			const { op: _, voice, ...values } = op;
			Object.assign(voiceAt(score, voice), values);
			return score;
		}
		case "set_notes": {
			const part = voiceAt(score, op.voice);
			const [from, to] = span(score, op.from_bar, op.to_bar);
			const inside = ({ start }: Note) => start >= from && start < to;
			const notes = op.notes.map((n) => noteOf(score, n));
			if (!notes.every(inside)) {
				throw new EditRefused(`Every new note has to start in bars ${op.from_bar} to ${op.to_bar}.`);
			}
			part.notes = [...part.notes.filter((note) => !inside(note)), ...notes];
			return score;
		}
		case "set_lyrics": {
			const { notes, name } = voiceAt(score, op.voice);
			const [from] = span(score, op.from_bar ?? 1, score.bars);
			const sung = notes.filter(({ start }) => start >= from);
			if (op.words.length > sung.length) {
				throw new EditRefused(
					`${name} has ${sung.length} notes there, and there are ${op.words.length} syllables.`,
				);
			}
			op.words.forEach((word, i) => {
				sung[i]!.word = word;
			});
			return score;
		}
		case "add_notes":
			voiceAt(score, op.voice).notes.push(...op.notes.map((n) => noteOf(score, n)));
			return score;
		case "write_notes": {
			voiceAt(score, op.voice);
			let next = score;
			for (const each of op.notes) {
				const { start, ...note } = noteOf(next, each);
				const sel = { p: op.voice - 1, from: start, to: E.q(start + note.length) };
				next = E.written(next, sel, [{ ...note, start: 0 }])!.score;
			}
			return next;
		}
		case "set_length": {
			const { notes, name } = voiceAt(score, op.voice);
			const p = op.voice - 1;
			const start = at(op);
			const note = notes.find((each) => same(each.start, start));
			if (note !== undefined) return made(E.lasting(score, E.pick(p, note), op.length, op.push ?? false));
			if (notes.some((each) => each.start < start && each.start + each.length > start + 1e-6)) {
				throw new EditRefused(`${name} is still holding a note at ${placeName(score, start)}.`);
			}
			const next = notes.find((each) => each.start > start);
			if (next === undefined) throw new EditRefused("Nothing comes after this rest, so it lasts to the end.");
			return made(E.lasting(score, { p, from: start, to: next.start }, op.length, op.push ?? false));
		}
		case "tuplet": {
			const { notes } = voiceAt(score, op.voice);
			const start = at(op);
			const note = notes.find((each) => same(each.start, start));
			const next = notes.find((each) => each.start > start)?.start ?? E.total(score);
			const rest = { p: op.voice - 1, from: start, to: Math.min(next, start + 4) };
			return made(E.tupled(score, note === undefined ? rest : E.pick(op.voice - 1, note), op.n));
		}
		case "mark_notes": {
			const sel = stretch(score, op);
			let next = op.clear === true ? made(E.plain(score, sel)) : score;
			for (const mark of op.marks ?? []) {
				if (!E.notesIn(next, sel).every((note) => note.marks?.includes(mark)))
					next = E.marked(next, sel, mark)!.score;
			}
			const [first] = E.notesIn(next, sel);
			if (op.dynamic !== undefined && first?.dynamic !== op.dynamic)
				next = E.loud(next, sel, op.dynamic)?.score ?? next;
			return next;
		}
		case "line":
			return made(E.lined(score, stretch(score, op), op.kind));
		case "paste_bars": {
			voiceAt(score, op.voice);
			const p = (op.to_voice ?? op.voice) - 1;
			if (p > score.parts.length) throw new EditRefused(`There is no voice ${op.to_voice}.`);
			const [from, to] = span(score, op.from_bar, op.from_bar + op.count - 1);
			if (op.to_bar > score.bars + 1)
				throw new EditRefused(`There is no bar ${op.to_bar}: the song has ${score.bars}.`);
			const clipping = E.copied(score, { p: op.voice - 1, from, to, bars: true });
			const there = E.starts(score)[op.to_bar - 1]!;
			return made(E.pasted(score, { p, from: there, to: there }, clipping, op.times ?? 1));
		}
		case "clear_bars": {
			voiceAt(score, op.voice);
			const [from, to] = span(score, op.from_bar, op.from_bar + op.count - 1);
			return made(E.erased(score, { p: op.voice - 1, from, to, bars: true }));
		}
		case "remove_note": {
			const part = voiceAt(score, op.voice);
			const gone = noteAt(score, part, at(op));
			part.notes = part.notes.filter((note) => note !== gone);
			return score;
		}
		case "change_note": {
			const note = noteAt(score, voiceAt(score, op.voice), at(op));
			if (op.pitch !== undefined) {
				note.pitch = pitchOf(op.pitch);
				delete note.spell;
			}
			if (op.to !== undefined) note.start = at(op.to);
			if (op.length !== undefined) note.length = E.q(op.length);
			if (op.word !== undefined) note.word = op.word;
			return score;
		}
		case "transpose": {
			voiceAt(score, op.voice);
			const [from, to] = span(score, op.from_bar ?? 1, op.to_bar ?? score.bars);
			return made(E.transposed(score, { p: op.voice - 1, from, to }, op.semitones));
		}
		case "transpose_song":
			return made(E.transposedSong(score, null, op.semitones));
		case "add_bars":
			return E.insertedBars(score, null, before(score, op.before), op.count).score;
		case "remove_bars":
			if (op.from_bar + op.count - 1 > score.bars) throw new EditRefused(`The song has ${score.bars} bars.`);
			if (op.count === score.bars) throw new EditRefused("A song keeps one bar at least.");
			return E.deletedBars(score, null, [op.from_bar - 1, op.from_bar + op.count - 2]).score;
		case "copy_bars": {
			const [from, to] = span(score, op.from_bar, op.from_bar + op.count - 1);
			const bar = before(score, op.before);
			const times = op.times ?? 1;
			const last = Math.max(0, score.parts.length - 1);
			const clipping = E.copied(score, { p: 0, last, from, to, bars: true });
			const roomy = E.insertedBars(score, null, bar, op.count * times).score;
			const there = E.starts(roomy)[bar]!;
			return score.parts.length === 0
				? roomy
				: E.pasted(roomy, { p: 0, last, from: there, to: there }, clipping, times)!.score;
		}
		case "set_section": {
			barThere(score, op.bar);
			const others = score.sections.filter(({ bar }) => bar !== op.bar - 1);
			score.sections = (op.name === "" ? others : [...others, { name: op.name, bar: op.bar - 1 }]).sort(
				(a, b) => a.bar - b.bar,
			);
			return score;
		}
		case "set_chords":
			return op.chords.reduce(
				(next, chord) => E.setChord(next, null, startOf(next, chord), chord.text).score,
				score,
			);
		case "set_text":
			return E.setText(score, null, at(op), op.text).score;
		case "set_key":
			barThere(score, op.bar);
			return made(E.setKey(score, null, op.bar - 1, op.fifths, op.minor ?? false));
		case "set_meter":
			barThere(score, op.bar);
			return made(E.setMeter(score, null, op.bar - 1, op.beats, op.unit));
		case "set_pickup":
			return made(E.setPickup(score, null, op.length));
		case "set_tempo_change":
			barThere(score, op.bar);
			return E.setTempo(score, null, op.bar - 1, op.bpm, op.text ?? "").score;
		case "set_swing":
			if (op.percent === 50) delete score.swing;
			else score.swing = op.percent;
			return score;
		case "set_sign": {
			barThere(score, op.bar);
			const patch = {
				...(op.repeat_start === undefined ? {} : { start: op.repeat_start }),
				...(op.repeat_end === undefined ? {} : { end: op.repeat_end }),
				...(op.endings === undefined ? {} : { volta: op.endings }),
				...(op.mark === undefined ? {} : { mark: op.mark }),
				...(op.jump === undefined ? {} : { jump: op.jump }),
				...(op.double_line === undefined ? {} : { double: op.double_line }),
				...(op.new_line === undefined ? {} : { line: op.new_line }),
			};
			return E.setSign(score, null, op.bar - 1, patch).score;
		}
	}
}

const same = (a: number, b: number) => Math.abs(a - b) < 1e-3;

function barThere(score: Score, bar: number): void {
	if (bar > score.bars) throw new EditRefused(`There is no bar ${bar}: the song has ${score.bars}.`);
}

/** The bar (from 0) new bars go in before; the end when none is named. */
function before(score: Score, bar: number | undefined): number {
	if (bar === undefined) return score.bars;
	if (bar > score.bars + 1) throw new EditRefused(`There is no bar ${bar}: the song has ${score.bars}.`);
	return bar - 1;
}

function span(score: Score, first: number, last: number): [number, number] {
	if (last < first || last > score.bars) {
		throw new EditRefused(`Bars ${first} to ${last} aren't in the song: it has ${score.bars}.`);
	}
	const lines = E.starts(score);
	return [lines[first - 1]!, lines[last]!];
}

type Place = { readonly bar: number; readonly at: number };

function stretch(score: Score, { voice, from, to }: { voice: number; from: Place; to: Place }): E.Sel {
	voiceAt(score, voice);
	const sel = { p: voice - 1, from: startOf(score, from), to: startOf(score, to) };
	if (E.notesIn(score, sel).length === 0) throw new EditRefused("There are no notes there.");
	return sel;
}

/** The time of a place. A decimal such as 1.3333 is the tuplet's or the triplet's time it stands for. */
function startOf(score: Score, { bar, at }: Place): number {
	const lines = E.starts(score);
	// A place past the end is in a bar like the last one: the check that follows says there is none.
	const size = lines.at(-1)! - lines.at(-2)!;
	const line = lines[bar - 1] ?? lines.at(-1)! + (bar - 1 - score.bars) * size;
	return E.q(line + exact(at));
}

/** A length or place typed as a decimal, as the fraction it is near: thirds, fifths and sevenths of a power of two. */
function exact(x: number): number {
	if (Number.isInteger(x * 4)) return x;
	const near = [3, 5, 7, 9].map((n) => Math.round(x * n * 4) / (n * 4)).find((each) => same(each, x));
	return E.q(near ?? x);
}

/** A new note as the engine keeps it. */
function noteOf(score: Score, note: NewNote): Note {
	const { chord, marks, dynamic } = note;
	const start = startOf(score, note);
	return {
		pitch: pitchOf(note.pitch),
		start,
		length: exact(note.length),
		word: note.word ?? "",
		...(chord === undefined || chord.length === 0 ? {} : { chord: chord.map(pitchOf) }),
		...(marks === undefined || marks.length === 0 ? {} : { marks: [...marks] }),
		...(dynamic === undefined ? {} : { dynamic }),
	};
}

function voiceAt(score: Score, voice: number): Part {
	const part = score.parts[voice - 1];
	if (part === undefined) throw new EditRefused(`There is no voice ${voice}: the song has ${score.parts.length}.`);
	return part;
}

function noteAt(score: Score, part: Part, start: number): Note {
	const note = part.notes.find((each) => same(each.start, start));
	if (note !== undefined) return note;
	const bar = E.barOf(score, start);
	const near = part.notes
		.filter((each) => E.barOf(score, each.start) === bar)
		.map((each) => placeName(score, each.start));
	throw new EditRefused(
		`No note of ${part.name} starts at ${placeName(score, start)}. In that bar its notes start at ${near.join(", ") || "none"}.`,
	);
}

/** Puts a voice's notes in order and refuses what the engine would. */
function checkPart(score: Score, part: Part): void {
	part.notes.sort((a, b) => a.start - b.start);
	const total = E.total(score);
	let end = 0;
	let last: Note | undefined;
	for (const note of part.notes) {
		const where = `${part.name} at ${placeName(score, note.start)}`;
		if ([note.pitch, ...(note.chord ?? [])].some((pitch) => pitch < PITCH_MIN || pitch > PITCH_MAX)) {
			throw new EditRefused(`${where}: the range is C1 to C7.`);
		}
		if (note.start + note.length > total + 1e-6) {
			throw new EditRefused(`${where}: the note runs past the end of the song. Add bars first.`);
		}
		if (note.start < end - 1e-6) {
			throw new EditRefused(
				`${where}: the note at ${placeName(score, last!.start)} is still sounding. Shorten it, or use another voice.`,
			);
		}
		end = E.q(note.start + note.length);
		last = note;
	}
}
