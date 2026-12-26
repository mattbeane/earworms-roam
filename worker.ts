// The Earworms kind on a session's worker: the agent's tools (make, read, edit, undo, redo, mode) and, while the session
// holds a score, a prompt section saying how to be this person's songwriting partner in the mode the score is in.

import {
	agentTool,
	arr,
	defineFacet,
	int,
	nullable,
	obj,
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
import { Done, EDIT_FIELDS, Mode, ScoreId, ScoreKind, ShownVoice } from "./contract.ts";
import { beatName, pitchName } from "./music.ts";
import { partnerPrompt } from "./partner.ts";

const SCORE_FROM = `\`score\` from ${agentTool(Workspace.name, "things")} or a make's answer`;

const INSTRUCTIONS = [
	"Read, then edit with the `revision` you read. A refusal that the score changed means someone edited it: read again.",
	"Positions and lengths are sixteenths of one 4/4 bar: at 0, 4, 8, 12 are beats 1 to 4. A note is named by its voice and where it starts.",
	"One edit is one step of the undo history, which people share with you: put a whole musical idea in one edit and label it as a musician would ('walk the bass up to F#').",
	"The engine holds one bar, one note at a time per voice, 12 voices, C1 to C7, no triplets. It spells accidentals with sharps only and has no key signature or chord symbols: write chords as several voices. Every written voice plays on the same keys sound.",
	"A voice with a take (`sung`) keeps its recording as sung: edits to its notes are heard in Keys. Never replace a sung voice's notes with an invention of yours unless asked; add a voice.",
	"You can't hear audio or play the score for the person: they press Play.",
].join("\n");

export default defineFacet((_host, self) => {
	thingTools(self, ScoreKind, {
		description: "Earworms: the person's song in progress as staff notation; read it, edit it musically, undo.",
		instructions: INSTRUCTIONS,
		tools: ({ here }) => [make(here), read(), edit(), step("undo"), step("redo"), mode()],
	});
	thingHarness(self, ScoreKind, (things) => ({
		prompt: [
			{
				key: "songwriting",
				render: () => {
					const nearest = things.at(-1);
					const held = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
					return nearest === undefined || held === undefined
						? undefined
						: partnerPrompt(nearest.thing, held.mode.value, agentTool(ScoreKind.name, "read"));
				},
			},
		],
	}));
});

function make(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Makes a view of the Earworms score in your session, or in a place (${WORKSPACE_FROM}). Every one shows the same ` +
			`engine's score. Answers \`{ score }\`; show it with ${agentTool(Workspace.name, "open")}. ${MAKER_NOTE}`,
		parameters: obj({ workspace: opt(WorkspaceId), name: str({ min: 1, max: 200 }) }),
		structuredOutputSchema: obj({ score: ScoreId }),
		execute: async ({ workspace, name }, _api, context) =>
			answered({
				score: await chord((ctx) => makeAsAgents(here, workspace, ScoreKind, { name, input: {} }, ctx), context),
			}),
	});
}

/** What `read` answers. */
const Shown = obj({
	revision: str(),
	title: str(),
	bpm: int(),
	mode: Mode,
	undo: nullable(str()),
	redo: nullable(str()),
	voices: arr(ShownVoice),
});

function read() {
	return defineTool({
		name: "read",
		description:
			`Reads the song (${SCORE_FROM}): its voices with every note, the \`revision\` an edit needs, what undo and redo ` +
			"would act on, and the mode you work in.",
		parameters: obj({ score: ScoreId }),
		structuredOutputSchema: Shown,
		replay: "safe",
		execute: async ({ score }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const ref = await getThingWith(ScoreKind, score, "read", ctx);
					const song = await ref.look({}, ctx);
					if (song.kind !== "ready") {
						throw new Error("Earworms isn't running. Ask the person to open Earworms.command, then read again.");
					}
					return {
						revision: song.revision,
						title: song.score.title,
						bpm: song.score.bpm,
						mode: ref.mode.value,
						undo: ref.history.value.undo,
						redo: ref.history.value.redo,
						voices: song.score.parts.map(({ name, clef, audio, notes }, i) => ({
							voice: i + 1,
							name,
							clef,
							sung: audio !== null,
							notes: notes.map(({ start, pitch, length, word }) => ({
								at: start,
								beat: beatName(start),
								pitch: pitchName(pitch),
								length,
								word,
							})),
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
			`Edits the song (${SCORE_FROM}) at the \`revision\` you read: \`ops\` apply in order, all or none, as one step ` +
			"of the undo history named `label`. Answers `{ did, revision }`: the new revision, ready for the next edit; " +
			"`did` is null when nothing changed.",
		parameters: obj({ score: ScoreId, ...EDIT_FIELDS }),
		structuredOutputSchema: Done,
		execute: async ({ score, ...args }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(ScoreKind, score, "write", ctx)).edit(args, ctx), context),
			),
	});
}

function step(way: "undo" | "redo") {
	return defineTool({
		name: way,
		description:
			`${way === "undo" ? "Takes back the newest" : "Brings back the last undone"} edit of the song (${SCORE_FROM}), ` +
			"whoever made it. Answers `{ did, revision }`: the edit's label, null when there was none.",
		parameters: obj({ score: ScoreId }),
		structuredOutputSchema: Done,
		execute: async ({ score }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(ScoreKind, score, "write", ctx))[way]({}, ctx), context),
			),
	});
}

function mode() {
	return defineTool({
		name: "mode",
		description: `Sets how you and the person work on the song (${SCORE_FROM}): only when they ask for the switch.`,
		parameters: obj({ score: ScoreId, mode: Mode }),
		structuredOutputSchema: obj({ mode: Mode }),
		execute: async ({ score, mode: next }, _api, context) => {
			await chord(
				async (ctx) => (await getThingWith(ScoreKind, score, "write", ctx)).setMode({ mode: next }, ctx),
				context,
			);
			return answered({ mode: next });
		},
	});
}
