// The Earworms kind (`beane.earworms.score`): the score of the Earworms engine on this machine, seen, played and edited by
// people and agents. The engine owns the score, its takes and its engraving; this kind mirrors them live and adds an
// undo history shared by everyone, the agent included. Data only: every facet imports it.

import {
	arr,
	bool,
	described,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { earwormsPlugin } from "./plugin.ts";

/** What the engine holds today (`notation.py`): one bar of 4/4 in sixteenths, one note at a time per voice. */
export const BAR = 16;
export const VOICES_MAX = 12;
export const PITCH_MIN = 24;
export const PITCH_MAX = 96;

export const Clef = oneOf("auto", "treble", "alto", "tenor", "bass");

/** A note as the engine stores it. */
export const Note = obj({ pitch: int(), start: int(), length: int(), word: str() });
export type Note = Static<typeof Note>;

/** A voice as the engine stores it; `audio` names the take it was sung in. */
export const Part = obj({ clef: Clef, name: str(), audio: nullable(str()), notes: arr(Note) });
export type Part = Static<typeof Part>;

export const Score = obj({ title: str(), bpm: int(), parts: arr(Part) });
export type Score = Static<typeof Score>;

/** The engine's score as last seen. `offline` keeps nothing: what isn't reachable isn't shown as current. */
export const Song = union([
	obj({ kind: lit("connecting") }),
	obj({ kind: lit("offline"), url: str() }),
	obj({ kind: lit("ready"), url: str(), revision: str(), score: Score, svg: str() }),
]);
export type Song = Static<typeof Song>;

/** What Undo and Redo would act on, in words; `null`: nothing. */
export const History = obj({ undo: nullable(str()), redo: nullable(str()) });
export type History = Static<typeof History>;

export const Mode = oneOf("workshop", "speedrun");
export type Mode = Static<typeof Mode>;

const Voice = described(int({ min: 1, max: VOICES_MAX }), "The voice's number, counted from 1 at the top staff");
const At = described(int({ min: 0, max: BAR - 1 }), "Sixteenths from the start of the bar: 0 is beat 1, 4 is beat 2");
const Length = described(int({ min: 1, max: BAR }), "In sixteenths: 4 is a quarter note");
const Pitch = described(str({ min: 2, max: 6 }), "Name and octave, such as C4 (middle C), F#3 or Bb2");
const Word = described(str({ max: 96 }), "The syllable sung on this note");
const Name = str({ min: 1, max: 96 });

/** A note as an edit writes it. */
export const NewNote = obj({ pitch: Pitch, at: At, length: Length, word: opt(Word) });
export type NewNote = Static<typeof NewNote>;

const VoiceNotes = arr(NewNote, { max: BAR });

/** One musical change. Ops of one edit apply in order, all or none. */
export const Op = union([
	obj({
		op: lit("change_note"),
		voice: Voice,
		at: At,
		pitch: opt(Pitch),
		to: opt(described(int({ min: 0, max: BAR - 1 }), "Where the note moves, in sixteenths")),
		length: opt(Length),
		word: opt(Word),
	}),
	obj({ op: lit("add_note"), voice: Voice, note: NewNote }),
	obj({ op: lit("remove_note"), voice: Voice, at: At }),
	obj({
		op: lit("transpose"),
		voice: Voice,
		semitones: int({ min: -48, max: 48 }),
		only: opt(described(arr(int({ min: 0, max: BAR - 1 })), "Only the notes at these positions; left out, all")),
	}),
	obj({ op: lit("set_notes"), voice: Voice, notes: VoiceNotes }),
	obj({
		op: lit("set_lyrics"),
		voice: Voice,
		words: described(arr(str({ max: 96 })), "One syllable per note, in order; '' for none"),
	}),
	obj({ op: lit("add_voice"), name: Name, clef: opt(Clef), notes: VoiceNotes }),
	obj({ op: lit("remove_voice"), voice: Voice }),
	obj({ op: lit("rename_voice"), voice: Voice, name: Name }),
	obj({ op: lit("set_clef"), voice: Voice, clef: Clef }),
	obj({ op: lit("set_title"), title: Name }),
	obj({ op: lit("set_tempo"), bpm: int({ min: 45, max: 200 }) }),
]);
export type Op = Static<typeof Op>;

/** What an edit takes; `EditArgs` is it whole. */
export const EDIT_FIELDS = { revision: str(), label: str({ min: 1, max: 80 }), ops: arr(Op, { min: 1, max: 64 }) };
export const EditArgs = obj(EDIT_FIELDS);

/** What an edit, an undo or a redo did: `did` is `null` when nothing changed. */
export const Done = obj({ did: nullable(str()), revision: str() });

/** The score's one view. */
export const ScoreView = earwormsPlugin.view("score");

export const ScoreKind = earwormsPlugin.thing("score", {
	version: 1,
	make: { atLeast: editor },
	state: { song: Song, history: History, mode: Mode },
	methods: {
		/** The score, asked of the engine now (the state follows it about a second behind). */
		look: method(obj({}), Song),
		/** A recorded take's WAV, base64: its bytes never change. */
		take: method(obj({ audio: str({ pattern: "^[a-f0-9]{32}\\.wav$" }) }), str()),
		/** Applies `ops` to the score at `revision`, all or none, as one step of the history. */
		edit: method(EditArgs, Done),
		undo: method(obj({}), Done),
		redo: method(obj({}), Done),
		setMode: method(obj({ mode: Mode })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["song", "history", "mode", "look", "take"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "edit", "undo", "redo", "setMode"],
			atLeast: participant,
		},
	},
});

export type ScoreId = IdOf<typeof ScoreKind>;
export const ScoreId = str<ScoreId>();

/** A voice as the agent reads it: names, not MIDI numbers. */
export const ShownVoice = obj({
	voice: int(),
	name: str(),
	clef: Clef,
	sung: described(bool(), "Has a recorded take, which keeps its original pitch and timing whatever the notes say"),
	notes: arr(obj({ at: int(), beat: str(), pitch: str(), length: int(), word: str() })),
});
