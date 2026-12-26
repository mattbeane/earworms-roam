// The commands of the hand editor, each applied as the page applies it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Score } from "../contract.ts";
import { edited, lengthName } from "../music.ts";
import {
	type Command,
	copied,
	dotted,
	erased,
	lasting,
	lettered,
	movedTo,
	notesIn,
	type Picked,
	pasted,
	pickedName,
	step,
	stretch,
	transposed,
	worded,
	written,
} from "../selection.ts";

/** One bar and a half of a voice: quarter, 8th, a quarter's rest, 8th, then a half in bar 2. */
const LINE: Score = {
	title: "Line",
	bpm: 90,
	bars: 2,
	sections: [],
	parts: [
		{
			clef: "auto",
			name: "Lead",
			clips: [{ audio: `${"a".repeat(32)}.wav`, at: 0, start: 0, bars: 2, offset: 0 }],
			notes: [
				{ pitch: 54, start: 2, length: 4, word: "It's" },
				{ pitch: 54, start: 6, length: 2, word: "just" },
				{ pitch: 48, start: 12, length: 2, word: "a" },
				{ pitch: 52, start: 16, length: 8, word: "port" },
			],
		},
	],
};
const pick = (from: number, to: number): Picked => ({ part: 0, from, to });
const after = (command: Command | null, score = LINE) => edited(score, command!.ops);
const line = (score: Score) =>
	score.parts[0]!.notes.map(({ start, length, word }) => `${start}+${length}${word}`).join(" ");
const it_s = pick(2, 6);
const just = pick(6, 8);
const rest = pick(8, 12);

describe("lengths", () => {
	it("of a note in place: shorter leaves a rest, longer covers what follows", () => {
		assert.equal(line(after(lasting(LINE, it_s, 2, false))), "2+2It's 6+2just 12+2a 16+8port");
		assert.equal(line(after(lasting(LINE, it_s, 5, false))), "2+5It's 7+1just 12+2a 16+8port");
		assert.equal(line(after(lasting(LINE, it_s, 8, false))), "2+8It's 12+2a 16+8port");
	});
	it("of a note, pushing what follows, and the song grows for it", () => {
		assert.equal(line(after(lasting(LINE, it_s, 6, true))), "2+6It's 8+2just 14+2a 18+8port");
		const long = after(lasting(LINE, pick(16, 24), 24, true));
		assert.deepEqual([long.bars, long.parts[0]!.clips[0]!.bars], [3, 3]);
	});
	it("of a rest: the next note comes in sooner or later and ends where it did, or all of it moves", () => {
		assert.equal(line(after(lasting(LINE, rest, 2, false))), "2+4It's 6+2just 10+4a 16+8port");
		assert.equal(line(after(lasting(LINE, rest, 5, false))), "2+4It's 6+2just 13+1a 16+8port");
		assert.equal(line(after(lasting(LINE, rest, 2, true))), "2+4It's 6+2just 10+2a 14+8port");
	});
	it("of one sign of a long rest, by as much as the sign changes", () => {
		// The rest from 14 to 16 follows `a`; the one before the first note is 0 to 2.
		assert.equal(line(after(lasting(LINE, pick(8, 10), 1, true))), "2+4It's 6+2just 11+2a 15+8port");
	});
	it("of several notes never cover one another; pushed, each takes its room", () => {
		assert.equal(line(after(lasting(LINE, pick(2, 14), 4, false))), "2+4It's 6+4just 12+4a 16+8port");
		assert.equal(line(after(lasting(LINE, pick(2, 8), 4, true))), "2+4It's 6+4just 14+2a 18+8port");
	});
	it("have names and dots", () => {
		assert.deepEqual([1, 3, 4, 5, 16, 20].map(lengthName), [
			"16th",
			"dotted 8th",
			"quarter",
			"quarter + 16th",
			"whole",
			"whole + quarter",
		]);
		assert.deepEqual([4, 6, 1, 5].map(dotted), [6, 4, null, null]);
	});
	it("after the last note say why not", () => {
		assert.throws(() => lasting(LINE, pick(24, 32), 4, false), /Nothing comes after/);
	});
});

describe("places", () => {
	it("move a note between its neighbors, cutting the one held into it", () => {
		assert.equal(line(after(movedTo(LINE, just, 5))), "2+3It's 5+2just 12+2a 16+8port");
		assert.equal(line(after(movedTo(LINE, just, 11))), "2+4It's 11+1just 12+2a 16+8port");
		assert.throws(() => movedTo(LINE, just, 12), /Another note starts there/);
		assert.throws(() => movedTo(LINE, just, 2), /Another note starts there/);
	});
	it("move several together, past each other's old places", () => {
		assert.equal(line(after(movedTo(LINE, pick(6, 14), 7))), "2+4It's 7+2just 13+2a 16+8port");
	});
	it("move the whole voice and its recording by the first", () => {
		const next = after(movedTo(LINE, it_s, 0));
		assert.equal(line(next), "0+4It's 4+2just 10+2a 14+8port");
		assert.equal(next.parts[0]!.clips[0]!.offset, -2);
	});
});

describe("pitches and words", () => {
	it("move notes by semitones, inside the range", () => {
		const up = after(transposed(LINE, pick(2, 8), 1));
		assert.deepEqual(
			up.parts[0]!.notes.map(({ pitch }) => pitch),
			[55, 55, 48, 52],
		);
		assert.throws(() => transposed(LINE, it_s, 60), /C1 to C7/);
	});
	it("write a note over a rest by its letter, near what is sung, then go on after it", () => {
		assert.equal(lettered(LINE, rest, "g"), 55);
		assert.equal(lettered(LINE, rest, "C"), 48);
		assert.equal(lettered(LINE, rest, "h"), undefined);
		const command = written(rest, 55, 2);
		assert.equal(line(after(command)), "2+4It's 6+2just 8+2 12+2a 16+8port");
		assert.deepEqual(command.next, pick(10, 12));
	});
	it("change a word, take notes out, copy and paste", () => {
		assert.equal(notesIn(after(worded(LINE, just, "jus-")), just)[0]!.word, "jus-");
		assert.equal(line(after(erased(LINE, pick(2, 8)))), "12+2a 16+8port");
		const clipping = copied(LINE, pick(2, 8));
		assert.equal(line(after(pasted(pick(16, 24), clipping))), "2+4It's 6+2just 12+2a 16+4It's 20+2just");
	});
});

it("picks the next note, more of them, and says what is picked", () => {
	assert.deepEqual(step(LINE, just, 1), pick(12, 14));
	assert.deepEqual(step(LINE, it_s, -1), it_s);
	assert.deepEqual(stretch(LINE, it_s, 1), pick(2, 8));
	assert.deepEqual(stretch(LINE, pick(2, 8), -1), it_s);
	assert.equal(pickedName(LINE, just), "F#3 · 8th · 1.2&");
	assert.equal(pickedName(LINE, rest), "rest · quarter · 1.3");
});
