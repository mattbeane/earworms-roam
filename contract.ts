// The Earworms plugin's contract. A song (`beane.earworms.song`) is one song of the Earworms engine on this machine, seen,
// played and edited by people and agents. The engine owns its notes, recordings and engraving; the kind mirrors them live
// and adds an undo history shared by everyone, the agent included. The library (`beane.earworms.library`) is the owner's: every
// song and scrap, the recordings waiting to come in, and the way from a scrap to a session of its own. Data only: every
// facet imports it.

import {
	arr,
	bool,
	checkValue,
	described,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nullable,
	num,
	obj,
	oneOf,
	opt,
	participant,
	Server,
	type Static,
	str,
	ThingId,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { earwormsPlugin } from "./plugin.ts";

/** What the engine holds (`notation.py`): sixteenths, and fractions of them, one note or chord at a time per voice. */
export const BAR = 16;
export const BARS_MAX = 128;
export const VOICES_MAX = 12;
export const PITCH_MIN = 24;
export const PITCH_MAX = 96;

/** A song's id in the engine: `main`, the song from before there were several, or twelve hex digits. */
export const EngineSong = str({ pattern: "^(main|[0-9a-f]{12})$" });

export const Clef = oneOf("auto", "treble", "alto", "tenor", "bass");

/**
 * A note as the engine stores it, in sixteenths from the start of the song: fractions in tuplets and below a 16th. Open, as a
 * part and a score are: what they hold beyond this (chords, marks, repeats and whatever a newer engine adds) goes back to
 * the engine as it came.
 */
export const Note = obj(
	{
		pitch: int(),
		start: num(),
		length: num(),
		word: str(),
		chord: opt(arr(int())),
		grace: opt(arr(int())),
		marks: opt(arr(str())),
		dynamic: opt(str()),
		spell: opt(str()),
	},
	{ open: true },
);
export type Note = Static<typeof Note>;

/** A stretch of a recording: `bars` of it from `start` in the take, heard from `at` in the song, all in whole notes. The
 * take itself lies `offset` sixteenths later than that says: one whose singer comes in on the and of 1. */
export const Clip = obj({ audio: str(), at: num(), start: num(), bars: num(), offset: num() });
export type Clip = Static<typeof Clip>;

/** A voice as the engine stores it; one with clips was sung. */
export const Part = obj(
	{
		clef: Clef,
		name: str(),
		clips: arr(Clip),
		notes: arr(Note),
		sound: opt(str()),
		volume: opt(num()),
		pan: opt(num()),
	},
	{ open: true },
);
export type Part = Static<typeof Part>;

/** A named place in the form, at bar `bar` (from 0). */
export const Section = obj({ name: str(), bar: int() });

const At0 = { at: num(), text: str() };
export const Score = obj(
	{
		title: str(),
		bpm: num(),
		bars: int(),
		sections: arr(Section),
		parts: arr(Part),
		keys: opt(arr(obj({ bar: int(), fifths: int() }, { open: true }))),
		meters: opt(arr(obj({ bar: int(), beats: int(), unit: int() }, { open: true }))),
		tempos: opt(arr(obj({ bar: int(), bpm: num() }, { open: true }))),
		signs: opt(arr(obj({ bar: int() }, { open: true }))),
		chords: opt(arr(obj(At0, { open: true }))),
		texts: opt(arr(obj(At0, { open: true }))),
		pickup: opt(num()),
		swing: opt(num()),
	},
	{ open: true },
);
export type Score = Static<typeof Score>;

/** Where a song came from. */
export const About = obj({
	/** The recording it was drafted from, as it was named; `null`: none. */
	source: nullable(str()),
	/** Whether that recording can be drafted again at another tempo. */
	recording: bool(),
	/** The words heard in it. */
	heard: str(),
	/** What its maker wrote when they threw it in. */
	note: str(),
	/** The song this is another version of. */
	version_of: nullable(str()),
});

/** The engine's song as last seen. `offline` keeps nothing: what isn't reachable isn't shown as current. */
export const Song = union([
	obj({ kind: lit("connecting") }),
	obj({ kind: lit("offline"), url: str() }),
	obj({ kind: lit("gone") }),
	obj({
		kind: lit("ready"),
		url: str(),
		song: str(),
		revision: str(),
		score: Score,
		svg: str(),
		about: About,
	}),
]);
export type Song = Static<typeof Song>;

/** What Undo and Redo would act on, in words; `null`: nothing. */
export const History = obj({ undo: nullable(str()), redo: nullable(str()) });
export type History = Static<typeof History>;

export const Mode = oneOf("workshop", "speedrun");
export type Mode = Static<typeof Mode>;

const Voice = described(int({ min: 1, max: VOICES_MAX }), "The voice's number, counted from 1 at the top staff");
const Bar = described(int({ min: 1, max: BARS_MAX }), "The bar's number, counted from 1 as musicians do");
const At = described(
	num({ min: 0, max: 64 }),
	"Where in the bar, in sixteenths: in 4/4 0 is beat 1, 4 is beat 2, 6 is the and of 2; a triplet's second eighth is 1.3333",
);
const Length = described(
	num({ min: 0.1, max: BAR * BARS_MAX }),
	"In sixteenths: 4 is a quarter note, 0.5 a 32nd; may cross barlines; inside a tuplet as written (2 for its eighths)",
);
const Pitch = described(str({ min: 2, max: 6 }), "Name and octave, such as C4 (middle C), F#3 or Bb2");
const Word = described(str({ max: 96 }), "The syllable sung on this note");
const Name = str({ min: 1, max: 96 });
const Count = int({ min: 1, max: BARS_MAX });

/** A note as an edit writes it. */
const Marks = arr(
	oneOf(
		...([
			"staccato",
			"staccatissimo",
			"tenuto",
			"accent",
			"marcato",
			"fermata",
			"breath",
			"trill",
			"mordent",
		] as const),
		...(["inverted mordent", "turn", "tremolo", "arpeggio", "slide"] as const),
	),
	{ max: 8 },
);
const Dynamic = oneOf("ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sfz", "fp");
export const NewNote = obj({
	bar: Bar,
	at: At,
	pitch: Pitch,
	length: Length,
	word: opt(Word),
	chord: opt(described(arr(Pitch, { max: 9 }), "The other notes of its chord")),
	marks: opt(Marks),
	dynamic: opt(Dynamic),
});
export type NewNote = Static<typeof NewNote>;

const VoiceNotes = arr(NewNote, { max: 1024 });

const Spot = obj({ bar: Bar, at: At });

/** One musical change. Ops of one edit apply in order, all or none. */
export const Op = union([
	obj({
		op: lit("change_note"),
		voice: Voice,
		bar: Bar,
		at: At,
		pitch: opt(Pitch),
		to: opt(described(obj({ bar: Bar, at: At }), "Where the note moves")),
		length: opt(Length),
		word: opt(Word),
	}),
	obj({ op: lit("add_notes"), voice: Voice, notes: VoiceNotes }),
	obj({
		op: described(
			lit("write_notes"),
			"As add_notes, but over whatever is there: notes that start under a new one go, one held into it is cut short",
		),
		voice: Voice,
		notes: VoiceNotes,
	}),
	obj({ op: lit("remove_note"), voice: Voice, bar: Bar, at: At }),
	obj({
		op: described(
			lit("set_length"),
			"How long the note that starts there lasts; where none starts, how long the rest from there to the next note lasts",
		),
		voice: Voice,
		bar: Bar,
		at: At,
		length: Length,
		push: opt(
			described(
				bool(),
				"True: everything after moves along. Else it stays: a longer one covers what follows, a shorter note leaves a " +
					"rest, and after a shorter rest the next note comes in sooner and ends where it did",
			),
		),
	}),
	obj({
		op: lit("transpose"),
		voice: Voice,
		semitones: int({ min: -48, max: 48 }),
		from_bar: opt(Bar),
		to_bar: opt(described(int({ min: 1, max: BARS_MAX }), "The last bar moved; both left out: the whole voice")),
	}),
	obj({
		op: lit("set_notes"),
		voice: Voice,
		from_bar: described(int({ min: 1, max: BARS_MAX }), "The first bar rewritten"),
		to_bar: described(int({ min: 1, max: BARS_MAX }), "The last bar rewritten; notes starting in other bars stay"),
		notes: VoiceNotes,
	}),
	obj({
		op: lit("set_lyrics"),
		voice: Voice,
		from_bar: opt(Bar),
		words: described(
			arr(str({ max: 96 }), { max: 1024 }),
			"One syllable per note, in order from `from_bar` (else the start); '' for none; notes past the last keep theirs",
		),
	}),
	obj({ op: lit("add_voice"), name: Name, clef: opt(Clef), notes: VoiceNotes }),
	obj({
		op: lit("move_voice"),
		voice: Voice,
		to: described(
			obj({ bar: Bar, at: At }),
			"Where the voice's first note goes; its other notes and its recordings move along, the song longer if need be",
		),
	}),
	obj({
		op: described(
			lit("paste_bars"),
			"Copies measures of a voice, notes and singing and all, over later ones: `to_bar` on, `times` in a row; the song grows for it",
		),
		voice: Voice,
		from_bar: Bar,
		count: Count,
		to_bar: described(int({ min: 1, max: BARS_MAX + 1 }), "The first measure written over; one past the end adds"),
		to_voice: opt(Voice),
		times: opt(int({ min: 1, max: 32 })),
	}),
	obj({ op: described(lit("clear_bars"), "Empties measures of a voice"), voice: Voice, from_bar: Bar, count: Count }),
	obj({
		op: described(
			lit("tuplet"),
			"Makes the note or rest there `n` equal notes in its time (3: a triplet); write the others after",
		),
		voice: Voice,
		bar: Bar,
		at: At,
		n: int({ min: 2, max: 9 }),
	}),
	obj({
		op: described(
			lit("mark_notes"),
			"Marks and dynamics on the notes from one place to another, on top of what they have",
		),
		voice: Voice,
		from: Spot,
		to: described(Spot, "The place after the last note"),
		marks: opt(Marks),
		dynamic: opt(Dynamic),
		clear: opt(described(bool(), "True: first take off every mark, line and dynamic there")),
	}),
	obj({
		op: lit("line"),
		voice: Voice,
		from: Spot,
		to: described(Spot, "The place after the last note"),
		kind: oneOf("slur", "crescendo", "diminuendo", "8va", "8vb"),
	}),
	obj({
		op: described(lit("set_chords"), "Chord symbols over the staves (Cm7, F13#11, Bb/D); '' takes one away"),
		chords: arr(obj({ bar: Bar, at: At, text: str({ max: 96 }) }), { max: 512 }),
	}),
	obj({
		op: lit("set_text"),
		bar: Bar,
		at: At,
		text: described(str({ max: 96 }), "A direction over the staves; '' for none"),
	}),
	obj({
		op: described(lit("set_key"), "The key from a bar on; notes keep their pitches and are spelled its way"),
		bar: Bar,
		fifths: described(int({ min: -7, max: 7 }), "Sharps, or flats below 0: Eb major is -3"),
		minor: opt(bool()),
	}),
	obj({
		op: described(lit("set_meter"), "The time signature from a bar on; notes stay where they are in time"),
		bar: Bar,
		beats: int({ min: 1, max: 16 }),
		unit: described(int({ min: 2, max: 16 }), "2, 4, 8 or 16"),
	}),
	obj({
		op: lit("set_pickup"),
		length: described(num({ min: 0, max: 32 }), "Sixteenths in the first bar; 0: a whole bar"),
	}),
	obj({
		op: described(
			lit("set_tempo_change"),
			"Another tempo from a bar on; bpm 0 takes it away. Not in a song with a recording",
		),
		bar: Bar,
		bpm: num({ min: 0, max: 300 }),
		text: opt(str({ max: 96 })),
	}),
	obj({
		op: lit("set_swing"),
		percent: described(int({ min: 50, max: 75 }), "Where offbeat eighths fall: 50 straight, 67 swung"),
	}),
	obj({
		op: described(lit("set_sign"), "Repeats, endings and jumps of a bar; what is left out stays"),
		bar: Bar,
		repeat_start: opt(bool()),
		repeat_end: opt(described(int({ min: 0, max: 9 }), "How many times in all it is played; 0: no repeat")),
		endings: opt(described(arr(int({ min: 1, max: 9 }), { max: 9 }), "Heard only these times through; []: always")),
		mark: opt(oneOf("", "segno", "coda", "to coda", "fine")),
		jump: opt(oneOf("", "D.C.", "D.C. al Fine", "D.C. al Coda", "D.S.", "D.S. al Fine", "D.S. al Coda")),
		double_line: opt(bool()),
		new_line: opt(described(bool(), "The page's line breaks before it")),
	}),
	obj({
		op: described(
			lit("set_sound"),
			"What a written voice plays on, how loud (1 as it is) and where (-1 left to 1 right)",
		),
		voice: Voice,
		sound: opt(oneOf("tine", "piano", "organ", "strings", "guitar", "bass", "flute", "brass", "choir", "marimba")),
		volume: opt(num({ min: 0, max: 2 })),
		pan: opt(num({ min: -1, max: 1 })),
	}),
	obj({
		op: described(lit("transpose_song"), "Every voice, its keys and chord symbols; recordings stay as sung"),
		semitones: int({ min: -24, max: 24 }),
	}),
	obj({ op: lit("remove_voice"), voice: Voice }),
	obj({ op: lit("rename_voice"), voice: Voice, name: Name }),
	obj({ op: lit("set_clef"), voice: Voice, clef: Clef }),
	obj({ op: lit("set_title"), title: Name }),
	obj({ op: lit("set_tempo"), bpm: num({ min: 45, max: 200 }) }),
	obj({
		op: lit("add_bars"),
		before: opt(described(int({ min: 1, max: BARS_MAX }), "Empty bars go in before this one; left out, at the end")),
		count: Count,
	}),
	obj({ op: lit("remove_bars"), from_bar: Bar, count: Count }),
	obj({
		op: lit("copy_bars"),
		from_bar: Bar,
		count: Count,
		before: opt(
			described(
				int({ min: 1, max: BARS_MAX }),
				"The copy (every voice, its recordings too) goes in before this bar; left out, at the end",
			),
		),
		times: opt(int({ min: 1, max: 32 })),
	}),
	obj({ op: lit("set_section"), bar: Bar, name: described(str({ max: 96 }), "Verse, Bridge…; '' takes it away") }),
]);
export type Op = Static<typeof Op>;

/** What an edit takes; `EditArgs` is it whole. */
export const EDIT_FIELDS = {
	revision: str(),
	label: str({ min: 1, max: 80 }),
	ops: arr(Op, { min: 1, max: 1024 }),
};
export const EditArgs = obj(EDIT_FIELDS);
/**
 * A whole score as a call carries it: JSON text. What a call is given has a closed shape, and a score's is open, so that nothing
 * of a newer engine's is lost on the way through here.
 */
export const packed = (score: Score): string => JSON.stringify(score);
/** The score of a `packed` one, checked. */
export function unpacked(text: string): Score {
	const score: unknown = JSON.parse(text);
	const problem = checkValue(Score, score);
	if (problem !== undefined) throw new Error(`not a score: ${JSON.stringify(problem).slice(0, 300)}`);
	return score as Score;
}

/** An edit made by hand on a page: the whole song after it, `packed`. */
export const PutArgs = obj({ revision: str(), label: str({ min: 1, max: 80 }), score: str({ max: 8_000_000 }) });

/** What a new draft of the recording takes. */
export const REDRAFT_FIELDS = {
	revision: str(),
	bpm: opt(described(num({ min: 45, max: 200 }), "The tempo they sang at; left out, guessed again")),
	pickup: opt(described(int({ min: 0, max: BAR - 1 }), "How many sixteenths come before the first full bar")),
};
export const RedraftArgs = obj(REDRAFT_FIELDS);

/** What an edit, an undo or a redo did: `did` is `null` when nothing changed. */
export const Done = obj({ did: nullable(str()), revision: str() });

/** A full song's letter, and one of its parts: `C`, `C5`. */
export const OptionId = str({ pattern: "^[A-Z]{1,2}$" });
const PartId = str({ pattern: "^[A-Z]{1,2}[1-9][0-9]?$" });

/** A full song made of a song: its form with every part's words and chords, how far it is, and what the person said of it. */
export const FullOption = obj({
	id: OptionId,
	name: str(),
	style: str(),
	key: str(),
	bpm: num(),
	seconds: num(),
	status: oneOf("waiting", "making", "ready", "failed", "stopped"),
	progress: described(num(), "0 to 1"),
	left: described(nullable(num()), "Seconds until it is ready, about"),
	error: str(),
	kept: described(
		nullable(num()),
		"How much of the person's tune was heard in it, in hundredths. Compare with `chance`: it tells a lost tune, not a good song",
	),
	chance: nullable(num()),
	rating: described(nullable(oneOf("share", "fine", "no")), "The person's: `share` is I'd play it for someone"),
	note: described(str(), "What the person wrote about it"),
	parts: arr(
		obj({
			part: PartId,
			name: str(),
			bars: int(),
			at: described(num(), "Seconds"),
			source: described(str(), "`song`: the person's own bars; `C5`: that part; empty: written for it"),
			words: str(),
			chords: str(),
		}),
	),
});
export type FullOption = Static<typeof FullOption>;
export const Full = obj({ maker: oneOf("ready", "missing"), options: arr(FullOption) });
export type Full = Static<typeof Full>;

const Tune =
	"`word@pitch:length` for a note and `z:length` for a rest, lengths in sixteenths: `They@C#4:2 z:2 moun-@F#4:2 " +
	"tain@E4:6 /`. One syllable to a note; one that goes on ends in a hyphen; `~@D4:2` holds the last over another note; `/` " +
	"ends a line of the words. Rests fill the part's end";

/** One part of a full song's form, as the agent writes it: the song's own bars, an earlier option's part, or new. */
export const FullPart = obj({
	name: described(str({ min: 1, max: 40 }), "Intro, Verse, Chorus, Bridge, Solo, Outro…"),
	bars: opt(described(int({ min: 1, max: 64 }), "Its length; needed for a new part")),
	song: opt(
		described(
			obj({
				from_bar: Bar,
				voice: opt(described(int({ min: 0, max: VOICES_MAX }), "The voice that is sung (1 if left out); 0: none")),
				answer: opt(described(int({ min: 0, max: VOICES_MAX }), "A voice an instrument plays")),
				times: opt(described(int({ min: 1, max: 16 }), "How many times over")),
			}),
			"The song's own bars, note for note, `bars` of them (else to its end). Never retype the person's tune: use this",
		),
	),
	use: opt(
		described(PartId, "An earlier option's part, such as `C5`: its notes, words and chords, moved into this key"),
	),
	sing: opt(described(str({ max: 8000 }), `What is sung, or replaces what was: ${Tune}`)),
	answer: opt(
		described(str({ max: 8000 }), "What an instrument plays between the sung lines, as in `sing`: `@F#4:2`"),
	),
	chords: opt(
		described(
			str({ max: 2000 }),
			"`F#m7 | Bm7 Dmaj7:8 C#7:12`: bars by `|`, a later chord with the sixteenth of the bar it starts at (else they share " +
				"the bar evenly). Fewer bars than the part has go round again. Replaces the chords it had",
		),
	),
	words: opt(
		described(
			str({ max: 2000 }),
			"The lyrics as sung, `/` between lines, where the notes' syllables don't spell them right. Same number of syllables",
		),
	),
});

export const FullAsk = obj({
	name: described(str({ min: 1, max: 60 }), "What it is, in a few words: Noir neo-soul"),
	style: described(
		str({ min: 1, max: 1500 }),
		"What it sounds like, for the model that plays it: genre, singer and delivery, instruments and what each does, groove, " +
			"room, mood. No artists' names, and no tempo or key. For another option's sound, give its `style` word for word",
	),
	key: described(str({ pattern: "^[A-G][#b]?m?$" }), "F#m, Bb…; the song's own bars are not moved, so it is theirs"),
	bpm: num({ min: 45, max: 200 }),
	parts: arr(FullPart, { min: 1, max: 40 }),
});
export type FullAsk = Static<typeof FullAsk>;

export const SongView = earwormsPlugin.view("song");

export const SongKind = earwormsPlugin.thing("song", {
	version: 1,
	make: { atLeast: editor },
	/** The engine's song to show; left out, a new one. */
	input: obj({ song: opt(EngineSong) }),
	state: { song: Song, history: History, mode: Mode },
	methods: {
		/** The song, asked of the engine now (the state follows it about a second behind). */
		look: method(obj({}), Song),
		/** A recording's WAV, base64: its bytes never change. */
		take: method(obj({ audio: str({ pattern: "^[a-f0-9]{32}\\.wav$" }) }), str()),
		/** Applies `ops` to the song at `revision`, all or none, as one step of the history. */
		edit: method(EditArgs, Done),
		put: method(PutArgs, Done),
		/** Drafts the recording's notes again, as one step of the history. */
		redraft: method(RedraftArgs, Done),
		undo: method(obj({}), Done),
		redo: method(obj({}), Done),
		setMode: method(obj({ mode: Mode })),
		/** Copies the song as it is now into another version of it; answers the engine's id for that. */
		version: method(obj({ title: Name }), obj({ song: str() })),
		/** Makes the song this is a version of be as this one is, as one step of that song's history. */
		keep: method(obj({}), Done),
		/** The full songs made of it. */
		full: method(obj({}), Full),
		/** Has full songs made, one after another; answers their letters. */
		orderFull: method(obj({ options: arr(FullAsk, { min: 1, max: 6 }) }), obj({ made: arr(OptionId), full: Full })),
		/** `again` makes one that failed; one that is ready is played anew as another option. */
		actFull: method(obj({ option: OptionId, act: oneOf("stop", "again") }), Full),
		/** Puts an option's notes, words and chords on a staff, as a version of the song; answers the engine's id for that. */
		staffFull: method(obj({ option: OptionId, title: Name }), obj({ song: str() })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["song", "history", "mode", "look", "take", "full"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: [
				"read",
				"edit",
				"put",
				"redraft",
				"undo",
				"redo",
				"setMode",
				"version",
				"keep",
				"orderFull",
				"actFull",
				"staffFull",
			],
			atLeast: participant,
		},
	},
});

export type SongId = IdOf<typeof SongKind>;
export const SongId = str<SongId>();

/** A voice as the agent reads it: names and bars, not MIDI numbers. */
export const ShownVoice = obj({
	voice: int(),
	name: str(),
	clef: Clef,
	sung_in_bars: described(
		arr(arr(int())),
		"First and last bar of each recording: it keeps its original pitch and timing whatever the notes say",
	),
	notes: described(arr(str()), "Each as `bar.beat (at) pitch xlength word`, such as `3.2& (6) F#4 x4 couch`"),
});

/** A song as the library lists it. */
export const LibrarySong = obj({
	song: str(),
	title: str(),
	bpm: num(),
	bars: int(),
	voices: arr(str()),
	words: str(),
	note: str(),
	heard: str(),
	source: nullable(str()),
	/** When it was recorded (else made), and last changed: seconds since 1970. */
	made: num(),
	changed: num(),
	shelved: bool(),
	version_of: nullable(str()),
});
export type LibrarySong = Static<typeof LibrarySong>;

/** A recording waiting in the inbox folder or in Voice Memos. */
export const Waiting = obj({ id: str(), name: str(), place: oneOf("inbox", "voice_memos"), recorded: num() });

const Place = oneOf("ready", "missing", "blocked");

/** Everything the library shows. */
export const Shelf = union([
	obj({ kind: lit("connecting") }),
	obj({ kind: lit("offline"), url: str() }),
	obj({
		kind: lit("ready"),
		url: str(),
		songs: arr(LibrarySong),
		waiting: arr(Waiting),
		inbox: str(),
		places: obj({ inbox: Place, voice_memos: Place }),
	}),
]);
export type Shelf = Static<typeof Shelf>;

/** How much of a recording one `add` carries, in base64 characters: under the 1 MiB a page may send at once. */
export const CHUNK = 600_000;

/** Where a song is worked on: its session, and the song in it. */
export const Opened = obj({ workspace: WorkspaceId, thing: ThingId });

/** The library app at Home. */
export const EarwormsApp = earwormsPlugin.view("library");

/** The owner's library of songs and scraps (see the file's head). */
export const Library = earwormsPlugin.remote("library", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { shelf: Shelf },
	methods: {
		/** A scrap in words: a line, a title, an idea. Answers its song. */
		scrap: method(obj({ text: str({ min: 1, max: 4000 }) }), obj({ song: str() })),
		/**
		 * A piece of a recording, in order; the last one makes the song (`null` before it). The same recording again is the
		 * same song (`known`).
		 */
		add: method(
			obj({
				upload: str({ min: 8, max: 64 }),
				name: str({ min: 1, max: 200 }),
				recorded: nullable(num()),
				data: str({ max: CHUNK }),
				last: bool(),
			}),
			nullable(obj({ song: str(), title: str(), known: bool() })),
		),
		/** Takes in a waiting recording. The file stays where it is. */
		bring: method(obj({ id: str({ max: 64 }) }), obj({ song: str(), title: str(), known: bool() })),
		shelve: method(obj({ song: EngineSong, shelved: bool() })),
		/** A song's score and recordings, to hear it from the list. */
		score: method(obj({ song: EngineSong }), Score),
		take: method(obj({ audio: str({ pattern: "^[a-f0-9]{32}\\.wav$" }) }), str()),
		/** The session a song is worked on in, made when it has none. */
		open: method(obj({ song: EngineSong }), Opened),
		/** Opens a song and asks its agent to take it three ways. */
		extrapolate: method(obj({ song: EngineSong, requestId: str({ min: 8, max: 64 }) }), Opened),
		/** Opens a song and asks its agent for three full songs of it, `steer` being what the person said about them. */
		yolo: method(obj({ song: EngineSong, steer: str({ max: 500 }), requestId: str({ min: 8, max: 64 }) }), Opened),
	},
});
