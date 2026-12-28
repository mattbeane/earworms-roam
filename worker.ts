// The song kind on a session's worker: the agent's tools (make, read, edit, redraft, undo, redo, version, keep, mode) and,
// while the session holds a song, a prompt section saying how to be this person's songwriting partner in its mode.

import {
	agentTool,
	arr,
	bool,
	defineFacet,
	described,
	int,
	nullable,
	num,
	obj,
	oneOf,
	opt,
	str,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingHarness,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { aboutThem } from "./about-them.ts";
import {
	Done,
	EDIT_FIELDS,
	Full,
	FullAsk,
	Mode,
	OptionId,
	REDRAFT_FIELDS,
	type Score,
	Section,
	ShownVoice,
	SongId,
	SongKind,
} from "./contract.ts";
import { barOf, meterAt } from "./engine/edit.js";
import { noteLine, placeName } from "./music.ts";
import { partnerPrompt } from "./partner.ts";

const OPEN = agentTool(Workspace.name, "open");
const SONG_FROM = `\`song\` from ${agentTool(Workspace.name, "things")} or a make's answer`;

const INSTRUCTIONS = [
	"Read, then edit with the `revision` you read. A refusal that the song changed means someone edited it: read again.",
	"A song is 1 to 128 bars; times are in sixteenths. A note is named by its voice, its `bar` (from 1) and where in the bar " +
		"it starts (`at`: in 4/4 0, 4, 8, 12 are beats 1 to 4). Notes may be held over barlines.",
	"One edit is one step of the undo history, which people share with you: put a whole musical idea in one edit and label " +
		"it as a musician would ('walk the bass up to F#').",
	"Rhythm: set_length changes a note's or a rest's length in place, or with `push` moves everything after it along. Push " +
		"takes the later notes of a sung voice off its recording, so there use it only when asked. write_notes writes over " +
		"what is there.",
	"To put measures of one voice over later ones use paste_bars; clear_bars empties them. Build form with bars: copy_bars repeats a phrase with its recordings, add_bars makes room, set_section names a verse. " +
		"Then vary the copies: a song that only repeats is a loop.",
	"Notation: tuplet, mark_notes, line, set_chords, set_key, set_meter, set_pickup, set_sign (repeats, endings, D.C.), " +
		"set_swing, set_sound. A note may be a chord (`chord`); lines that move apart are separate voices. Only grace notes, " +
		"verses after the first and stems are for the person's hand alone.",
	"A sung voice keeps its recording as sung; edits to its notes are heard in Keys. Never replace a sung voice's notes with " +
		"an invention of yours unless asked; add a voice.",
	"A melody that starts on the wrong beat: move_voice puts its first note where it belongs and takes the rest and the " +
		"recording along. Never move its notes one by one: they would leave the voice behind.",
	"A song drafted from a recording is a guess: pitches near right, rhythm as good as its tempo. If it reads wrong, the " +
		"tempo is probably half, double or off: ask them for it (or how it counts in) and redraft before fixing notes. " +
		"Redraft replaces that voice's notes, so do it before editing them.",
	`To show alternatives, make a version, edit that, and show it with ${OPEN}: each opens beside the first, so they can ` +
		"hear one against the other. keep makes the first song be as a version is, as one undoable step there.",
	"Full songs are whole songs of 2 to 3 minutes, sung and played by a model on this computer, and named A, B, C with parts A1, A2. " +
		"make_full_songs orders them, only when the person asks (Yolo is asking); each takes about 8 minutes, one after another, and " +
		"shows up on their page by itself, so don't wait for it. Read full_songs first: it has what they said of each. They " +
		"talk in parts: 'the hook of A2, the bridge of C6, in the genre of B' is one new option whose parts `use` those, with B's " +
		"`style` word for word, one key and one tempo; write only what joins them. Match what they describe to the parts' names and " +
		"words, and say which parts you took. A part is its notes, words and chords: how a band played it is in the sound alone, " +
		"which you can't hear, so for a riff ask them to sing it, or describe it in the style.",
	"In a full song the person's own bars go in with `song`, and chords under them that suit their oddest notes. A song of hook " +
		"alone disappoints: write a B section that contrasts in register, rhythm and harmony, and leads back. Sung lines lie " +
		"between A2 and F#4 for a man, an octave up for a woman, with a breath at each line's end. Check that every word has its notes.",
	"You can't hear audio or play the song for the person: they press Play.",
].join("\n");

export default defineFacet((_host, self) => {
	thingTools(self, SongKind, {
		description: "Earworms: the person's songs as staff notation; read one, edit it musically, undo, try versions.",
		instructions: INSTRUCTIONS,
		tools: ({ here }) => [
			make(here),
			read(),
			edit(),
			redraft(),
			step("undo"),
			step("redo"),
			version(here),
			keep(),
			mode(),
			fullSongs(),
			makeFullSongs(),
			fullSong(),
			fullToStaff(here),
		],
	});
	thingHarness(self, SongKind, (things) => ({
		prompt: [
			{
				key: "songwriting",
				render: () => {
					const held = things.flatMap(({ thing, ref }) => {
						const song = withTicks(ref, "read");
						return song === undefined ? [] : [{ thing, song }];
					});
					const nearest = held.at(-1);
					if (nearest === undefined) return undefined;
					return partnerPrompt({
						names: held.map(({ thing, song }) => `“${song.name.value}” (\`${thing}\`)`),
						mode: nearest.song.mode.value,
						read: agentTool(SongKind.name, "read"),
						who: aboutThem(),
					});
				},
			},
		],
	}));
});

function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Starts a new, empty song in your session, or in a place (${WORKSPACE_FROM}). Answers \`{ song }\`; show it ` +
			`with ${OPEN}. ${MAKER_NOTE}`,
		parameters: obj({ workspace: opt(WorkspaceId), name: str({ min: 1, max: 96 }) }),
		structuredOutputSchema: obj({ song: SongId }),
		execute: async ({ workspace, name }, _api, context) =>
			answered({
				song: await chord(async (ctx) => {
					const song = await makeAsAgents(here, workspace, SongKind, { name, input: {} }, ctx);
					const ref = await getThingWith(SongKind, song, "write", ctx);
					const now = await ref.look({}, ctx);
					if (now.kind === "ready") {
						const ops = [{ op: "set_title" as const, title: name }];
						await ref.edit({ revision: now.revision, label: "name it", ops }, ctx);
					}
					return song;
				}, context),
			}),
	});
}

/** What `read` answers. */
const Shown = obj({
	revision: str(),
	title: str(),
	bpm: num(),
	bars: int(),
	sections: arr(Section),
	meter: str(),
	over_the_staves: described(arr(str()), "Keys, meters, tempos, chord symbols, texts and repeats, by bar"),
	mode: Mode,
	undo: nullable(str()),
	redo: nullable(str()),
	from: obj({ recording: nullable(str()), can_redraft: bool(), heard: str(), note: str(), is_a_version: bool() }),
	voices: arr(ShownVoice),
});

const meterOf = (score: Score) => {
	const { beats, unit } = meterAt(score, 0);
	return { beats, unit };
};

/** What stands over the staves, one line for each thing, in order. */
function overStaves(score: Score): string[] {
	const said = [
		...(score.keys ?? []).map(
			(k) => [k.bar, `key of ${Math.abs(k.fifths)} ${k.fifths < 0 ? "flats" : "sharps"}`] as const,
		),
		...(score.meters ?? []).map((m) => [m.bar, `${m.beats}/${m.unit}`] as const),
		...(score.tempos ?? []).map((t) => [t.bar, `${t.bpm} beats a minute`] as const),
		...(score.signs ?? []).map(({ bar, ...sign }) => [bar, JSON.stringify(sign)] as const),
	].map(([bar, text]) => [bar, `bar ${bar + 1}: ${text}`] as const);
	const placed = [...(score.chords ?? []), ...(score.texts ?? [])].map(
		({ at, text }) => [barOf(score, at), `${placeName(score, at)} ${text}`] as const,
	);
	return [
		...(score.pickup === undefined ? [] : [`pickup of ${score.pickup} sixteenths`]),
		...(score.swing === undefined ? [] : [`swing ${score.swing}%`]),
		...[...said, ...placed].sort(([a], [b]) => a - b).map(([, text]) => text),
	];
}

function read() {
	return defineTool({
		name: "read",
		description:
			`Reads a song (${SONG_FROM}): its form, its voices with every note (or those of bars \`from_bar\` to \`to_bar\`), ` +
			"the `revision` an edit needs, what undo and redo would act on, where it came from, and the mode you work in. " +
			"Section bars count from 1.",
		parameters: obj({ song: SongId, from_bar: opt(int({ min: 1 })), to_bar: opt(int({ min: 1 })) }),
		structuredOutputSchema: Shown,
		replay: "safe",
		execute: async ({ song, from_bar = 1, to_bar = Number.POSITIVE_INFINITY }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await getThingWith(SongKind, song, "read", ctx);
					const now = await ref.look({}, ctx);
					if (now.kind === "gone") throw new Error("This song is no longer in the Earworms library.");
					if (now.kind !== "ready") {
						throw new Error("Earworms isn't running. Ask the person to open Earworms.command, then read again.");
					}
					const { score, about } = now;
					const inside = (start: number) => {
						const bar = barOf(score, start) + 1;
						return bar >= from_bar && bar <= to_bar;
					};
					return {
						revision: now.revision,
						title: score.title,
						bpm: score.bpm,
						bars: score.bars,
						sections: score.sections.map(({ name, bar }) => ({ name, bar: bar + 1 })),
						meter: Object.values(meterOf(score)).join("/"),
						over_the_staves: overStaves(score),
						mode: ref.mode.value,
						undo: ref.history.value.undo,
						redo: ref.history.value.redo,
						from: {
							recording: about.source,
							can_redraft: about.recording,
							heard: about.heard,
							note: about.note,
							is_a_version: about.version_of !== null,
						},
						voices: score.parts.map(({ name, clef, clips, notes }, i) => ({
							voice: i + 1,
							name,
							clef,
							sung_in_bars: clips.map(({ at, bars }) => [
								barOf(score, at * 16) + 1,
								barOf(score, (at + bars) * 16 - 0.01) + 1,
							]),
							notes: notes.filter(({ start }) => inside(start)).map((note) => noteLine(score, note)),
						})),
					};
				}, context),
			),
	});
}

function edit() {
	return defineTool({
		name: "edit",
		description:
			`Edits a song (${SONG_FROM}) at the \`revision\` you read: \`ops\` apply in order, all or none, as one step of ` +
			"the undo history named `label`. Answers `{ did, revision }`: the new revision, ready for the next edit; `did` " +
			"is null when nothing changed.",
		parameters: obj({ song: SongId, ...EDIT_FIELDS }),
		structuredOutputSchema: Done,
		execute: async ({ song, ...args }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(SongKind, song, "write", ctx)).edit(args, ctx), context),
			),
	});
}

function redraft() {
	return defineTool({
		name: "redraft",
		description:
			`Listens again to the recording a song (${SONG_FROM}) was drafted from, at the tempo the person says it has, and ` +
			"replaces that voice's notes and the song's tempo and length: one undoable step. Answers `{ did, revision }`.",
		parameters: obj({ song: SongId, ...REDRAFT_FIELDS }),
		structuredOutputSchema: Done,
		execute: async ({ song, ...args }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(SongKind, song, "write", ctx)).redraft(args, ctx), context),
			),
	});
}

function step(way: "undo" | "redo") {
	return defineTool({
		name: way,
		description:
			`${way === "undo" ? "Takes back the newest" : "Brings back the last undone"} edit of a song (${SONG_FROM}), ` +
			"whoever made it. Answers `{ did, revision }`: the edit's label, null when there was none.",
		parameters: obj({ song: SongId }),
		structuredOutputSchema: Done,
		execute: async ({ song }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(SongKind, song, "write", ctx))[way]({}, ctx), context),
			),
	});
}

function version(here: SessionObjects["here"]) {
	return defineTool({
		name: "version",
		description:
			`Copies a song (${SONG_FROM}) as it is now into another version of it, in your session, to try something on ` +
			`without touching the first. Answers \`{ song }\`: the version, to read, edit and show with ${OPEN}.`,
		parameters: obj({ song: SongId, title: str({ min: 1, max: 96 }) }),
		structuredOutputSchema: obj({ song: SongId }),
		execute: async ({ song, title }, _api, context) =>
			answered({
				song: await chord(async (ctx) => {
					const made = await (await getThingWith(SongKind, song, "write", ctx)).version({ title }, ctx);
					return makeAsAgents(here, undefined, SongKind, { name: title, input: { song: made.song } }, ctx);
				}, context),
			}),
	});
}

function keep() {
	return defineTool({
		name: "keep",
		description:
			`Makes the first song be as this version (${SONG_FROM}) is, all but its title, as one step of the first song's ` +
			"undo history: only when the person chose it. Answers `{ did, revision }` of the first song.",
		parameters: obj({ song: SongId }),
		structuredOutputSchema: Done,
		execute: async ({ song }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(SongKind, song, "write", ctx)).keep({}, ctx), context),
			),
	});
}

function mode() {
	return defineTool({
		name: "mode",
		description: `Sets how you and the person work on a song (${SONG_FROM}): only when they ask for the switch.`,
		parameters: obj({ song: SongId, mode: Mode }),
		structuredOutputSchema: obj({ mode: Mode }),
		execute: async ({ song, mode: next }, _api, context) => {
			await chord(
				async (ctx) => (await getThingWith(SongKind, song, "write", ctx)).setMode({ mode: next }, ctx),
				context,
			);
			return answered({ mode: next });
		},
	});
}

function fullSongs() {
	return defineTool({
		name: "full-songs",
		description:
			`Reads the full songs made of a song (${SONG_FROM}): each option's style, form, words and chords, how far it is, and ` +
			"what the person said of it.",
		parameters: obj({ song: SongId }),
		structuredOutputSchema: Full,
		replay: "safe",
		execute: async ({ song }, _api, context) =>
			answered(await chord(async (ctx) => (await getThingWith(SongKind, song, "read", ctx)).full({}, ctx), context)),
	});
}

function makeFullSongs() {
	return defineTool({
		name: "make-full-songs",
		description:
			`Has full songs made of a song (${SONG_FROM}), one after another, all or none ordered. A part is the song's own bars ` +
			"(`song`), a part of an earlier option (`use`) or new (`bars` with `sing`, `answer`, `chords`); what you give beside " +
			"`song` or `use` replaces that of it. Answers their letters at once; they are ready minutes later.",
		parameters: obj({ song: SongId, options: arr(FullAsk, { min: 1, max: 6 }) }),
		structuredOutputSchema: obj({ made: arr(OptionId), full: Full }),
		execute: async ({ song, options }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(SongKind, song, "write", ctx)).orderFull({ options }, ctx),
					context,
				),
			),
	});
}

function fullSong() {
	return defineTool({
		name: "full-song",
		description:
			`Stops the making of a full song, or makes it \`again\` (${SONG_FROM}): one that failed in its place, one that is ` +
			"ready as another option of the same score.",
		parameters: obj({ song: SongId, option: OptionId, act: oneOf("stop", "again") }),
		structuredOutputSchema: Full,
		execute: async ({ song, ...args }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(SongKind, song, "write", ctx)).actFull(args, ctx), context),
			),
	});
}

function fullToStaff(here: SessionObjects["here"]) {
	return defineTool({
		name: "full-song-to-staff",
		description:
			`Puts a full song's score (${SONG_FROM}: what is sung with its words, what answers, its chords and form) on a staff, as a ` +
			`version of the song in your session. Answers \`{ song }\`: the version, to read, edit and show with ${OPEN}.`,
		parameters: obj({ song: SongId, option: OptionId, title: str({ min: 1, max: 96 }) }),
		structuredOutputSchema: obj({ song: SongId }),
		execute: async ({ song, option, title }, _api, context) =>
			answered({
				song: await chord(async (ctx) => {
					const made = await (await getThingWith(SongKind, song, "write", ctx)).staffFull({ option, title }, ctx);
					return makeAsAgents(here, undefined, SongKind, { name: title, input: { song: made.song } }, ctx);
				}, context),
			}),
	});
}
