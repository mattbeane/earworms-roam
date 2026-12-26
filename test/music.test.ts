// Edits as pure functions: what each op does, and what is refused and why.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Op } from "../contract.ts";
import { beatName, edited, pitchName, pitchOf } from "../music.ts";
import { SONG } from "./real-engine.ts";

const after = (...ops: Op[]) => edited(SONG, ops);

describe("names", () => {
	it("reads sharps, flats and both cases, and writes sharps", () => {
		assert.deepEqual(["C4", "f#3", "Bb2", "C♯4", "Cb4", "B#3"].map(pitchOf), [60, 54, 46, 61, 59, 60]);
		assert.deepEqual([60, 46].map(pitchName), ["C4", "A#2"]);
		assert.throws(() => pitchOf("H4"), /no pitch/);
	});
	it("counts the bar as musicians do", () => {
		assert.deepEqual([0, 5, 10, 15].map(beatName), ["1", "2e", "3&", "4a"]);
	});
});

describe("ops", () => {
	it("change one note's pitch, place, length and word, leaving the rest and the original alone", () => {
		const before = structuredClone(SONG);
		const next = after({ op: "change_note", voice: 1, at: 8, pitch: "B4", to: 10, length: 2, word: "beans" });
		assert.deepEqual(next.parts[0]!.notes[2], { pitch: 71, start: 10, length: 2, word: "beans" });
		assert.deepEqual(next.parts[0]!.notes.slice(0, 2), SONG.parts[0]!.notes.slice(0, 2));
		assert.deepEqual(SONG, before);
	});
	it("apply in order: a voice added, then moved up", () => {
		const next = after(
			{ op: "add_voice", name: "Alto", notes: [{ pitch: "C4", at: 0, length: 16 }] },
			{ op: "transpose", voice: 3, semitones: 4 },
		);
		assert.deepEqual(next.parts[2], {
			clef: "auto",
			name: "Alto",
			audio: null,
			notes: [{ pitch: 64, start: 0, length: 16, word: "" }],
		});
	});
	it("transpose only the notes named", () => {
		const pitches = after({ op: "transpose", voice: 1, semitones: -1, only: [4] }).parts[0]!.notes.map(
			(n) => n.pitch,
		);
		assert.deepEqual(pitches, [64, 66, 72]);
	});
	it("let two notes swap places within one edit", () => {
		const next = after(
			{ op: "change_note", voice: 1, at: 0, to: 6, length: 2 },
			{ op: "change_note", voice: 1, at: 4, to: 0 },
		);
		assert.deepEqual(
			next.parts[0]!.notes.map((n) => [n.start, n.word]),
			[
				[0, "your"],
				[6, "Eat"],
				[8, "peas"],
			],
		);
	});
	it("keep notes in order when one is added before others", () => {
		const next = after(
			{ op: "remove_note", voice: 1, at: 0 },
			{ op: "add_note", voice: 1, note: { pitch: "D4", at: 2, length: 2 } },
		);
		assert.deepEqual(
			next.parts[0]!.notes.map((n) => n.start),
			[2, 4, 8],
		);
	});
});

describe("refusals", () => {
	const refusals: readonly (readonly [string, Op, RegExp])[] = [
		["overlap", { op: "change_note", voice: 1, at: 0, length: 5 }, /beat 2: the note on beat 1 is still sounding/],
		["the barline", { op: "change_note", voice: 1, at: 8, length: 9 }, /past the end/],
		["the range", { op: "transpose", voice: 1, semitones: 48 }, /C1 to C7/],
		["a voice that isn't there", { op: "remove_voice", voice: 3 }, /no voice 3/],
		["a note that isn't there", { op: "remove_note", voice: 1, at: 1 }, /start at 0, 4, 8/],
		["syllables that don't fit", { op: "set_lyrics", voice: 1, words: ["one"] }, /3 notes, and there are 1/],
	];
	for (const [what, op, why] of refusals) it(what, () => void assert.throws(() => after(op), why));

	it("the tempo, once a take is in the score", () => {
		const sung = structuredClone(SONG);
		sung.parts[0]!.audio = `${"a".repeat(32)}.wav`;
		assert.throws(() => edited(sung, [{ op: "set_tempo", bpm: 90 }]), /locked/);
	});
});
