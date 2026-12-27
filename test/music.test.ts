// Edits as pure functions: what each op does, and what is refused and why.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Op, Score } from "../contract.ts";
import { edited, noteLine, pitchName, pitchOf, placeName } from "../music.ts";
import { SONG } from "./real-engine.ts";

const after = (...ops: Op[]) => edited(SONG, ops);
const take = `${"a".repeat(32)}.wav`;

/** Four bars, a whole note in each, sung as one take of four bars. */
const FOUR: Score = {
	title: "Four",
	bpm: 100,
	bars: 4,
	sections: [
		{ name: "Verse", bar: 0 },
		{ name: "Tag", bar: 3 },
	],
	parts: [
		{
			clef: "auto",
			name: "Lead",
			clips: [{ audio: take, at: 0, start: 0, bars: 4, offset: 0 }],
			notes: [60, 62, 64, 65].map((pitch, i) => ({ pitch, start: i * 16, length: 16, word: String(i + 1) })),
		},
	],
};
const words = (score: Score) => score.parts[0]!.notes.map(({ start, word }) => `${start / 16}:${word}`).join(" ");
const clips = (score: Score) => score.parts[0]!.clips.map(({ at, start, bars }) => `${at}<${start}+${bars}`).join(" ");
const form = (score: Score) => score.sections.map(({ name, bar }) => `${name}@${bar}`).join(" ");

describe("names", () => {
	it("reads sharps, flats and both cases, and writes sharps", () => {
		assert.deepEqual(["C4", "f#3", "Bb2", "C♯4", "Cb4", "B#3"].map(pitchOf), [60, 54, 46, 61, 59, 60]);
		assert.deepEqual(
			[60, 46].map((pitch) => pitchName(pitch)),
			["C4", "A#2"],
		);
		assert.throws(() => pitchOf("H4"), /no pitch/);
	});
	it("counts bars and beats as musicians do", () => {
		assert.deepEqual(
			[0, 5, 26, 63].map((start) => placeName(FOUR, start)),
			["1.1", "1.2e", "2.3&", "4.4a"],
		);
		assert.equal(noteLine(FOUR, { pitch: 66, start: 38, length: 4, word: "couch" }), "3.2& (6) F#4 x4 couch");
	});
});

describe("notes", () => {
	it("change one note's pitch, place, length and word, leaving the rest and the original alone", () => {
		const before = structuredClone(SONG);
		const to = { bar: 1, at: 10 };
		const next = after({ op: "change_note", voice: 1, bar: 1, at: 8, pitch: "B4", to, length: 2, word: "beans" });
		assert.deepEqual(next.parts[0]!.notes[2], { pitch: 71, start: 10, length: 2, word: "beans" });
		assert.deepEqual(next.parts[0]!.notes.slice(0, 2), SONG.parts[0]!.notes.slice(0, 2));
		assert.deepEqual(SONG, before);
	});
	it("apply in order: bars added, a voice written over the barline, then moved up", () => {
		const next = after(
			{ op: "add_bars", count: 1 },
			{ op: "add_voice", name: "Alto", notes: [{ bar: 1, at: 8, pitch: "C4", length: 16 }] },
			{ op: "transpose", voice: 3, semitones: 4 },
		);
		assert.equal(next.bars, 2);
		assert.deepEqual(next.parts[2]!.notes, [{ pitch: 64, start: 8, length: 16, word: "" }]);
	});
	it("transpose and set words from a bar on", () => {
		const next = edited(FOUR, [
			{ op: "transpose", voice: 1, semitones: 12, from_bar: 2, to_bar: 3 },
			{ op: "set_lyrics", voice: 1, from_bar: 3, words: ["oh"] },
		]);
		assert.deepEqual(
			next.parts[0]!.notes.map(({ pitch }) => pitch),
			[60, 74, 76, 65],
		);
		assert.equal(words(next), "0:1 1:2 2:oh 3:4");
	});
	it("rewrite some bars and leave the others", () => {
		const notes = [{ bar: 2, at: 0, pitch: "G4", length: 4, word: "new" }];
		const next = edited(FOUR, [{ op: "set_notes", voice: 1, from_bar: 2, to_bar: 3, notes }]);
		assert.equal(words(next), "0:1 1:new 3:4");
		const outside = [{ bar: 4, at: 0, pitch: "G4", length: 4 }];
		assert.throws(
			() => edited(FOUR, [{ op: "set_notes", voice: 1, from_bar: 2, to_bar: 3, notes: outside }]),
			/start in bars 2 to 3/,
		);
	});
	it("let two notes swap places within one edit", () => {
		const next = after(
			{ op: "change_note", voice: 1, bar: 1, at: 0, to: { bar: 1, at: 6 }, length: 2 },
			{ op: "change_note", voice: 1, bar: 1, at: 4, to: { bar: 1, at: 0 } },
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
});

describe("bars", () => {
	it("open in the middle: notes, sections and the rest of a recording move along", () => {
		const next = edited(FOUR, [{ op: "add_bars", before: 3, count: 2 }]);
		assert.deepEqual(
			[next.bars, words(next), clips(next), form(next)],
			[6, "0:1 1:2 4:3 5:4", "0<0+2 4<2+2", "Verse@0 Tag@5"],
		);
	});
	it("close up: what was in them goes, a recording heard on from after them", () => {
		const next = edited(FOUR, [{ op: "remove_bars", from_bar: 2, count: 2 }]);
		assert.deepEqual(
			[next.bars, words(next), clips(next), form(next)],
			[2, "0:1 1:4", "0<0+1 1<3+1", "Verse@0 Tag@1"],
		);
	});
	it("copy with their recordings, several times", () => {
		const next = edited(FOUR, [{ op: "copy_bars", from_bar: 2, count: 1, before: 1, times: 2 }]);
		assert.deepEqual([next.bars, words(next), clips(next)], [6, "0:2 1:2 2:1 3:2 4:3 5:4", "0<1+1 1<1+1 2<0+4"]);
		assert.equal(edited(FOUR, [{ op: "copy_bars", from_bar: 1, count: 4 }]).bars, 8);
	});
	it("cut a note held over a line that opens or closes", () => {
		const held = structuredClone(FOUR);
		held.parts[0]!.notes = [{ pitch: 60, start: 8, length: 24, word: "" }];
		assert.equal(edited(held, [{ op: "add_bars", before: 2, count: 1 }]).parts[0]!.notes[0]!.length, 8);
		assert.equal(edited(held, [{ op: "remove_bars", from_bar: 2, count: 1 }]).parts[0]!.notes[0]!.length, 8);
	});
	it("name, rename and unname a section", () => {
		const named = edited(FOUR, [
			{ op: "set_section", bar: 3, name: "Bridge" },
			{ op: "set_section", bar: 1, name: "Intro" },
			{ op: "set_section", bar: 4, name: "" },
		]);
		assert.equal(form(named), "Intro@0 Bridge@2");
	});
});

describe("notation", () => {
	const bar1 = { voice: 1, bar: 1, at: 0 };
	it("pastes measures over later ones, singing and all, and clears them", () => {
		const next = edited(FOUR, [{ op: "paste_bars", voice: 1, from_bar: 1, count: 2, to_bar: 4 }]);
		assert.deepEqual([next.bars, words(next), clips(next)], [5, "0:1 1:2 2:3 3:1 4:2", "0<0+3 3<0+2"]);
		const clear = edited(FOUR, [{ op: "clear_bars", voice: 1, from_bar: 2, count: 2 }]);
		assert.deepEqual([clear.bars, words(clear), clips(clear)], [4, "0:1 3:4", "0<0+1 3<3+1"]);
		const other = edited(SONG, [
			{ op: "paste_bars", voice: 1, from_bar: 1, count: 1, to_bar: 2, to_voice: 2, times: 2 },
		]);
		assert.deepEqual([other.bars, other.parts[1]!.notes.length], [3, 7]);
	});
	it("writes a triplet with decimals for its thirds", () => {
		const next = after(
			{ op: "set_length", ...bar1, length: 4 },
			{ op: "tuplet", ...bar1, n: 3 },
			{
				op: "write_notes",
				voice: 1,
				notes: [
					{ bar: 1, at: 1.3333, pitch: "F4", length: 2 },
					{ bar: 1, at: 2.667, pitch: "G4", length: 2 },
				],
			},
		);
		assert.deepEqual(
			next.parts[0]!.notes.slice(0, 4).map((note) => noteLine(next, note)),
			[
				"1.1 (0) E4 x1.3333 Eat",
				"1.1+1.3333 (1.3333) F4 x1.3333",
				"1.1+2.6667 (2.6667) G4 x1.3333",
				"1.2 (4) G4 x4 your",
			],
		);
	});
	it("holds chords, marks, lines, chord symbols, a key, a meter and repeats", () => {
		const all = { voice: 1, from: { bar: 1, at: 0 }, to: { bar: 1, at: 8 } };
		const next = after(
			{
				op: "write_notes",
				voice: 1,
				notes: [{ ...{ bar: 1, at: 8 }, pitch: "C5", length: 8, chord: ["Eb5"], marks: ["accent"], dynamic: "f" }],
			},
			{ op: "mark_notes", ...all, marks: ["staccato"], dynamic: "p" },
			{ op: "line", ...all, kind: "slur" },
			{ op: "set_chords", chords: [{ bar: 1, at: 0, text: "Cm7" }] },
			{ op: "set_key", bar: 1, fifths: -3 },
			{ op: "set_sign", bar: 1, repeat_start: true, repeat_end: 2 },
			{ op: "set_swing", percent: 67 },
			{ op: "set_sound", voice: 2, sound: "bass" },
		);
		assert.equal(noteLine(next, next.parts[0]!.notes[2]!), "1.3 (8) C5+Eb5 x8 [accent, f]");
		assert.equal(noteLine(next, next.parts[0]!.notes[0]!), "1.1 (0) E4 x4 Eat [staccato, p]");
		assert.deepEqual(
			[next.chords, next.signs, next.swing],
			[[{ at: 0, text: "Cm7" }], [{ bar: 0, start: true, end: 2 }], 67],
		);
		assert.equal(next.parts[1]!.sound, "bass");
		const waltz = edited(FOUR, [{ op: "set_meter", bar: 1, beats: 3, unit: 4 }]);
		assert.deepEqual([waltz.bars, placeName(waltz, 16)], [6, "2.2"]);
		// Clearing the marks leaves the notes.
		assert.deepEqual(
			edited(next, [{ op: "mark_notes", ...all, clear: true }]).parts[0]!.notes[0],
			SONG.parts[0]!.notes[0],
		);
	});
});

describe("a voice", () => {
	it("moves whole by its first note, its recording along, and back to where it was", () => {
		const roomy = structuredClone(FOUR);
		roomy.parts[0]!.notes.at(-1)!.length = 8;
		const later = edited(roomy, [{ op: "move_voice", voice: 1, to: { bar: 1, at: 2 } }]);
		assert.deepEqual(
			later.parts[0]!.notes.map(({ start }) => start),
			[2, 18, 34, 50],
		);
		assert.deepEqual([later.bars, later.parts[0]!.clips[0]!.offset], [4, 2]);
		assert.deepEqual(edited(later, [{ op: "move_voice", voice: 1, to: { bar: 1, at: 0 } }]), roomy);
	});
	it("makes the song longer when it has to, and leaves the other voices", () => {
		const next = edited(FOUR, [{ op: "move_voice", voice: 1, to: { bar: 1, at: 2 } }]);
		assert.deepEqual([next.bars, clips(next)], [5, "0<0+5"]);
		const two = after({ op: "move_voice", voice: 1, to: { bar: 1, at: 4 } });
		assert.deepEqual(two.parts[1], SONG.parts[1]);
	});
});

describe("refusals", () => {
	const refusals: readonly (readonly [string, Op, RegExp])[] = [
		[
			"overlap",
			{ op: "change_note", voice: 1, bar: 1, at: 0, length: 5 },
			/1\.2: the note at 1\.1 is still sounding/,
		],
		["the end", { op: "change_note", voice: 1, bar: 1, at: 8, length: 9 }, /past the end of the song/],
		["the range", { op: "transpose", voice: 1, semitones: 48 }, /C1 to C7/],
		["a voice that isn't there", { op: "remove_voice", voice: 3 }, /no voice 3/],
		["a note that isn't there", { op: "remove_note", voice: 1, bar: 1, at: 1 }, /start at 1\.1, 1\.2, 1\.3/],
		[
			"too many syllables",
			{ op: "set_lyrics", voice: 1, words: ["a", "b", "c", "d"] },
			/3 notes there, and there are 4/,
		],
		["more than 128 bars", { op: "add_bars", count: 128 }, /128 measures at most/],
		["every bar gone", { op: "remove_bars", from_bar: 1, count: 1 }, /one bar at least/],
		["a section past the end", { op: "set_section", bar: 2, name: "B" }, /no bar 2/],
	];
	for (const [what, op, why] of refusals) it(what, () => void assert.throws(() => after(op), why));

	it("the tempo, once a recording is in the song", () => {
		assert.throws(() => edited(FOUR, [{ op: "set_tempo", bpm: 90 }]), /locked/);
	});
});
