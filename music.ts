// Pitch names, bar positions and edits: pure functions over the engine's score. An op that would break the engine's rules
// (one bar, one note at a time, C1 to C7) is refused in words a musician or an agent can act on.

import {
	BAR,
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

/** An edit the score can't take, and why. */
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

/** Position `at` as musicians count it: 0 is `1`, 7 is `2a`. */
export function beatName(at: number): string {
	return `${Math.floor(at / 4) + 1}${["", "e", "&", "a"][at % 4]}`;
}

/** `score` with `ops` applied in order; `score` itself stays as it was. */
export function edited(score: Score, ops: readonly Op[]): Score {
	const next: Score = structuredClone(score);
	for (const op of ops) apply(next, op);
	next.parts.forEach(checkPart);
	return next;
}

function apply(score: Score, op: Op): void {
	switch (op.op) {
		case "set_title":
			score.title = op.title;
			return;
		case "set_tempo":
			// As the engine's page: a take is audio at the tempo it was sung in.
			if (op.bpm !== score.bpm && score.parts.some(({ audio }) => audio !== null)) {
				throw new EditRefused("The tempo is locked while a recorded take is in the score.");
			}
			score.bpm = op.bpm;
			return;
		case "add_voice":
			if (score.parts.length >= VOICES_MAX) throw new EditRefused(`The score holds ${VOICES_MAX} voices at most.`);
			score.parts.push({ clef: op.clef ?? "auto", name: op.name, audio: null, notes: op.notes.map(noteOf) });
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
		case "set_notes":
			voiceAt(score, op.voice).notes = op.notes.map(noteOf);
			return;
		case "set_lyrics": {
			const { notes, name } = voiceAt(score, op.voice);
			if (op.words.length !== notes.length) {
				throw new EditRefused(`${name} has ${notes.length} notes, and there are ${op.words.length} syllables.`);
			}
			notes.forEach((note, i) => {
				note.word = op.words[i]!;
			});
			return;
		}
		case "add_note":
			voiceAt(score, op.voice).notes.push(noteOf(op.note));
			return;
		case "remove_note": {
			const part = voiceAt(score, op.voice);
			const gone = noteAt(part, op.at);
			part.notes = part.notes.filter((note) => note !== gone);
			return;
		}
		case "change_note": {
			const note = noteAt(voiceAt(score, op.voice), op.at);
			if (op.pitch !== undefined) note.pitch = pitchOf(op.pitch);
			if (op.to !== undefined) note.start = op.to;
			if (op.length !== undefined) note.length = op.length;
			if (op.word !== undefined) note.word = op.word;
			return;
		}
		case "transpose": {
			const part = voiceAt(score, op.voice);
			const moved = op.only === undefined ? part.notes : [...new Set(op.only)].map((at) => noteAt(part, at));
			for (const note of moved) note.pitch += op.semitones;
			return;
		}
	}
}

function noteOf({ pitch, at, length, word }: NewNote): Note {
	return { pitch: pitchOf(pitch), start: at, length, word: word ?? "" };
}

function voiceAt(score: Score, voice: number): Part {
	const part = score.parts[voice - 1];
	if (part === undefined) throw new EditRefused(`There is no voice ${voice}: the score has ${score.parts.length}.`);
	return part;
}

function noteAt(part: Part, at: number): Note {
	const note = part.notes.find(({ start }) => start === at);
	if (note !== undefined) return note;
	const starts = part.notes.map(({ start }) => start).join(", ");
	throw new EditRefused(
		`No note of ${part.name} starts at ${at} (beat ${beatName(at)}). Its notes start at ${starts || "none"}.`,
	);
}

/** Puts a voice's notes in order and refuses what the engine would. */
function checkPart(part: Part): void {
	part.notes.sort((a, b) => a.start - b.start);
	let end = 0;
	let before: Note | undefined;
	for (const note of part.notes) {
		const where = `${part.name}, beat ${beatName(note.start)}`;
		if (note.pitch < PITCH_MIN || note.pitch > PITCH_MAX) throw new EditRefused(`${where}: the range is C1 to C7.`);
		if (note.start + note.length > BAR) throw new EditRefused(`${where}: the note runs past the end of the bar.`);
		if (note.start < end) {
			throw new EditRefused(
				`${where}: the note on beat ${beatName(before!.start)} is still sounding. Shorten it, or use another voice.`,
			);
		}
		end = note.start + note.length;
		before = note;
	}
}
