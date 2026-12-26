// What a hand does to the notes it picked: each command answers the ops of one edit and what is picked after it. Pure, so
// the keys, the palette and the mouse all do the same thing. Places are sixteenths from the start of the song.

import { BAR, type Note, type Op, type Score } from "./contract.ts";
import { EditRefused, lengthName, pitchName, placeName } from "./music.ts";

/** A stretch of one voice: a note, a rest (no note starts in it), or several notes. */
export type Picked = { readonly part: number; readonly from: number; readonly to: number };

/** An edit by hand: its name in the history, its ops, and what is picked once it is made. */
export type Command = { readonly label: string; readonly ops: readonly Op[]; readonly next: Picked };

/** Notes copied: their voice's words and pitches, places counted from the first one's. */
export type Clipping = readonly Note[];

const LETTERS: Readonly<Record<string, number>> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

const where = (start: number) => ({ bar: Math.floor(start / BAR) + 1, at: start % BAR });
const endOf = (note: Note) => note.start + note.length;

/** The notes that start in what is picked. */
export function notesIn(score: Score, { part, from, to }: Picked): readonly Note[] {
	return score.parts[part]?.notes.filter(({ start }) => start >= from && start < to) ?? [];
}

/** The note at `start` of voice `part`, picked. */
export function pickNote(part: number, note: Note): Picked {
	return { part, from: note.start, to: endOf(note) };
}

/** Everything a voice sings. */
export function pickAll(score: Score, part: number): Picked {
	return { part, from: 0, to: score.bars * BAR };
}

/** The note after what is picked, or before it (`by` -1); the picked one at the voice's end. */
export function step(score: Score, picked: Picked, by: 1 | -1): Picked {
	const { notes } = score.parts[picked.part]!;
	const next =
		by === 1 ? notes.find(({ start }) => start >= picked.to) : notes.findLast(({ start }) => start < picked.from);
	return next === undefined ? picked : pickNote(picked.part, next);
}

/** `picked` stretched over one note more (`by` 1), or one less. */
export function stretch(score: Score, picked: Picked, by: 1 | -1): Picked {
	if (by === 1) {
		const next = step(score, picked, 1);
		return { ...picked, to: Math.max(picked.to, next.to) };
	}
	const inside = notesIn(score, picked);
	return inside.length < 2 ? picked : { ...picked, to: endOf(inside.at(-2)!) };
}

/** `picked` moved by `semitones`. */
export function transposed(score: Score, picked: Picked, semitones: number): Command | null {
	const notes = notesIn(score, picked);
	if (notes.length === 0 || semitones === 0) return null;
	const [first] = notes;
	return {
		label:
			notes.length === 1
				? `${pitchName(first!.pitch)} to ${pitchName(checked(first!.pitch + semitones))}`
				: `move ${notes.length} notes ${semitones > 0 ? "up" : "down"}`,
		ops: notes.map(({ start, pitch }) => ({
			op: "change_note",
			voice: picked.part + 1,
			...where(start),
			pitch: pitchName(checked(pitch + semitones)),
		})),
		next: picked,
	};
}

/** `picked` made `length` long: a note, a rest (the note after it moves), or each of several notes. */
export function lasting(score: Score, picked: Picked, length: number, push: boolean): Command | null {
	const { part, from, to } = picked;
	const voice = part + 1;
	const notes = notesIn(score, picked);
	const later = (after: number) => score.parts[part]!.notes.find(({ start }) => start > after);
	const label = `${notes.length === 0 ? "rest" : notes.length === 1 ? pitchName(notes[0]!.pitch) : `${notes.length} notes`}: ${lengthName(length)}`;
	if (notes.length === 0) {
		if (length === to - from) return null;
		const next = later(from);
		if (next === undefined) throw new EditRefused("Nothing comes after this rest, so it lasts to the end.");
		// A long rest is drawn as several signs. The one picked changes by this much, and so does the whole of it.
		const whole = next.start - from + length - (to - from);
		return {
			label,
			ops: [{ op: "set_length", voice, ...where(from), length: whole, push }],
			next: { ...picked, to: from + length },
		};
	}
	if (notes.length === 1) {
		const [note] = notes;
		if (note!.length === length) return null;
		return {
			label,
			ops: [{ op: "set_length", voice, ...where(note!.start), length, push }],
			next: { part, from: note!.start, to: note!.start + length },
		};
	}
	if (push) {
		const grown = notes.reduce((sum, note) => sum + length - note.length, 0);
		return {
			label,
			// From the last to the first, so that none has moved yet when its turn comes.
			ops: notes.toReversed().map(({ start }) => ({ op: "set_length", voice, ...where(start), length, push })),
			next: { ...picked, to: to + grown },
		};
	}
	// Several at once never cover each other or what follows them: each lasts to the next at most.
	const room = (note: Note) => Math.min(length, (later(note.start)?.start ?? Number.POSITIVE_INFINITY) - note.start);
	return {
		label,
		ops: notes.map((note) => ({ op: "change_note", voice, ...where(note.start), length: room(note) })),
		next: picked,
	};
}

/** The length with or without its dot; `null` where there is no such sign. */
export function dotted(length: number): number | null {
	if ([2, 4, 8, 16].includes(length)) return length * 1.5;
	return [3, 6, 12, 24].includes(length) ? length / 1.5 : null;
}

/** What is picked, silent. */
export function erased(score: Score, picked: Picked): Command | null {
	const notes = notesIn(score, picked);
	if (notes.length === 0) return null;
	return {
		label: notes.length === 1 ? `take out ${pitchName(notes[0]!.pitch)}` : `take out ${notes.length} notes`,
		ops: notes.map(({ start }) => ({ op: "remove_note", voice: picked.part + 1, ...where(start) })),
		next: picked,
	};
}

/**
 * What is picked, starting at `start` instead. A voice's first note takes the whole voice and its recording along. Any
 * other note stays between its neighbors: one held into it is cut short, and it lasts to the next at most.
 */
export function movedTo(score: Score, picked: Picked, start: number): Command | null {
	const { part, from, to } = picked;
	const { notes: all, name } = score.parts[part]!;
	const notes = notesIn(score, picked);
	const [first] = notes;
	if (first === undefined || start === first.start) return null;
	const voice = part + 1;
	const by = start - first.start;
	const next = { part, from: from + by, to: to + by };
	if (start < 0) throw new EditRefused("That is before the song starts.");
	if (first === all[0]) {
		return {
			label: `start ${name} at ${placeName(start)}`,
			ops: [{ op: "move_voice", voice, to: where(start) }],
			next,
		};
	}
	const last = notes.at(-1)!;
	const before = all[all.indexOf(first) - 1]!;
	const after = all[all.indexOf(last) + 1];
	if (start <= before.start || (after !== undefined && last.start + by >= after.start)) {
		throw new EditRefused("Another note starts there. Move that one first, or drag this one less far.");
	}
	const cut = endOf(before) > start;
	const length = Math.min(last.length, (after?.start ?? BAR * score.bars) - last.start - by);
	return {
		label: `move ${notes.length === 1 ? pitchName(first.pitch) : `${notes.length} notes`} to ${placeName(start)}`,
		ops: [
			...(cut ? [{ op: "change_note" as const, voice, ...where(before.start), length: start - before.start }] : []),
			// The one that leads goes first, so that none is ever taken for the one it passes.
			...(by > 0 ? notes.toReversed() : notes).map((note) => ({
				op: "change_note" as const,
				voice,
				...where(note.start),
				to: where(note.start + by),
				...(note === last ? { length } : {}),
			})),
		],
		next: { ...next, to: last.start + by + length },
	};
}

/** A note written where `picked` starts, over what is there; what comes after it is picked next. */
export function written(picked: Picked, pitch: number, length: number, word = ""): Command {
	const { part, from } = picked;
	const note = { ...where(from), pitch: pitchName(checked(pitch)), length, word };
	return {
		label: `write ${pitchName(pitch)}`,
		ops: [{ op: "write_notes", voice: part + 1, notes: [note] }],
		next: { part, from: from + length, to: from + 2 * length },
	};
}

/** The syllable on the picked note. */
export function worded(score: Score, picked: Picked, word: string): Command | null {
	const [note] = notesIn(score, picked);
	if (note === undefined || note.word === word) return null;
	return {
		label: word === "" ? "take a word out" : `sing “${word}”`.slice(0, 80),
		ops: [{ op: "change_note", voice: picked.part + 1, ...where(note.start), word }],
		next: picked,
	};
}

export function copied(score: Score, picked: Picked): Clipping {
	const notes = notesIn(score, picked);
	return notes.map((note) => ({ ...note, start: note.start - notes[0]!.start }));
}

/** `clipping` written where `picked` starts, over what is there. */
export function pasted(picked: Picked, clipping: Clipping): Command | null {
	const last = clipping.at(-1);
	if (last === undefined) return null;
	const { part, from } = picked;
	return {
		label: clipping.length === 1 ? "paste a note" : `paste ${clipping.length} notes`,
		ops: [
			{
				op: "write_notes",
				voice: part + 1,
				notes: clipping.map(({ start, pitch, length, word }) => ({
					...where(from + start),
					pitch: pitchName(pitch),
					length,
					word,
				})),
			},
		],
		next: { part, from, to: from + endOf(last) },
	};
}

/** The pitch of a letter nearest what is sung around `picked`: C after B3 is C4. */
export function lettered(score: Score, picked: Picked, letter: string): number | undefined {
	const degree = LETTERS[letter.toLowerCase()];
	if (degree === undefined) return undefined;
	const { notes } = score.parts[picked.part]!;
	const near = notes.findLast(({ start }) => start < picked.from) ?? notes.find(({ start }) => start >= picked.from);
	const around = near?.pitch ?? 60;
	return degree + 12 * Math.ceil((around - degree) / 12 - 0.5);
}

/** What is picked, in words: `F#3 · quarter · 3.2&`. */
export function pickedName(score: Score, picked: Picked): string {
	const notes = notesIn(score, picked);
	const at = placeName(notes[0]?.start ?? picked.from);
	if (notes.length === 0) return `rest · ${lengthName(picked.to - picked.from)} · ${at}`;
	const [first] = notes;
	if (notes.length > 1) return `${notes.length} notes · from ${at}`;
	return `${pitchName(first!.pitch)} · ${lengthName(first!.length)} · ${at}`;
}

function checked(pitch: number): number {
	if (pitch < 24 || pitch > 96) throw new EditRefused("The range is C1 to C7.");
	return pitch;
}
