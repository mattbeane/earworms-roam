// What this plugin keeps: which engine song each song thing shows, each engine song's undo history, and which session each is
// worked on in. A history belongs to the engine's song, so every thing showing it shares one. Its head is the song as
// this plugin last knew it: a song found at another revision was edited in Earworms' own page, and that edit joins the
// history as a step like any other. It checks no caller (the things layer and the library's admission do).

import {
	arr,
	evolveTable,
	type FacetHost,
	int,
	json,
	method,
	nullable,
	num,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
	ThingId,
	type Tx,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Clef, Opened, Score, Section, SongId, unpacked } from "./contract.ts";
import { earwormsPlugin } from "./plugin.ts";

/** How many steps back a song keeps. */
const STEPS_MAX = 100;

/** A step back or forward: what to call it and the score to return to. */
export const Step = obj({ label: str(), score: Score });
export type Step = Static<typeof Step>;

/** Both ends of a song's history; `null`: nothing that way. */
const Ends = obj({ undo: nullable(Step), redo: nullable(Step) });
export type Ends = Static<typeof Ends>;

/** A song as it is known; its score `packed`. */
const Known = { song: str(), revision: str(), score: str() };
const Labelled = obj({ ...Known, label: str() });

export const EarwormsStore = earwormsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		bind: method(obj({ thing: SongId, song: str() })),
		unbind: method(obj({ thing: SongId })),
		/** The engine's song a thing shows; `null` for a thing never bound. */
		boundTo: method(obj({ thing: SongId }), nullable(str())),
		/** The song as the engine has it now: another revision than the last known is a step made elsewhere, called `label`. */
		seen: method(Labelled, Ends),
		/** This plugin's edit: the way back from it is the score before. */
		did: method(Labelled, Ends),
		/** A step taken: it moves to the other end. */
		stepped: method(obj({ ...Known, from: str<"undo" | "redo">() }), Ends),
		place: method(obj({ song: str() }), nullable(Opened)),
		setPlace: method(obj({ song: str(), workspace: WorkspaceId, thing: ThingId })),
		/** The songbook: the project songs' sessions are made in; `null` before the first. */
		songbook: method(obj({}), nullable(WorkspaceId)),
		setSongbook: method(obj({ workspace: WorkspaceId })),
	},
});

const Bound = earwormsPlugin.table("bound", {
	version: 1,
	columns: { thing: SongId, song: str() },
	key: ["thing"],
});

const NoteV1 = obj({ pitch: int(), start: int(), length: int(), word: str() });

/** A score as version 1 of the tables kept it: a recording lay on its bars, with no `offset`. */
const ScoreV1 = obj({
	title: str(),
	bpm: num(),
	bars: int(),
	sections: arr(Section),
	parts: arr(
		obj({
			clef: Clef,
			name: str(),
			clips: arr(obj({ audio: str(), at: int(), start: int(), bars: int() })),
			notes: arr(NoteV1),
		}),
	),
});

/** A score as version 2 kept it: whole sixteenths, and nothing beyond notes and recordings. */
const ScoreV2 = obj({
	title: str(),
	bpm: num(),
	bars: int(),
	sections: arr(Section),
	parts: arr(
		obj({
			clef: Clef,
			name: str(),
			clips: arr(obj({ audio: str(), at: int(), start: int(), bars: int(), offset: int() })),
			notes: arr(NoteV1),
		}),
	),
});

/** Version 1's scores with an `offset` for every recording: they read as they were, on their bars. */
const offset = (old: unknown): Static<typeof ScoreV2> => {
	const score = old as Static<typeof ScoreV1>;
	return {
		...score,
		parts: score.parts.map((part) => ({ ...part, clips: part.clips.map((clip) => ({ ...clip, offset: 0 })) })),
	};
};
const KeptV2 = json(ScoreV2, { version: 2, migrate: offset });
/** Version 3: everything a score holds since. Version 2's is one that says none of it. */
const KeptScore = json(Score, {
	version: 3,
	migrate: (old, from) => (from === 1 ? offset(old) : (old as Static<typeof Score>)),
});

/** One row per song: the score as last known, and how many steps there are each way. */
export const HeadsV1 = earwormsPlugin.table("heads", {
	version: 1,
	columns: { song: str(), revision: str(), score: json(ScoreV1, { version: 1 }), undo: int(), redo: int() },
	key: ["song"],
});

export const HeadsV2 = evolveTable(HeadsV1, (t) => t.json("score", KeptV2));
const Heads = evolveTable(HeadsV2, (t) => t.json("score", KeptScore));

/** The steps: number `n` of a way, the highest the next to take. */
export const StepsV1 = earwormsPlugin.table("steps", {
	version: 1,
	columns: { song: str(), way: str(), n: int(), label: str(), score: json(ScoreV1, { version: 1 }) },
	key: ["song", "way", "n"],
});
export const StepsV2 = evolveTable(StepsV1, (t) => t.json("score", KeptV2));
const Steps = evolveTable(StepsV2, (t) => t.json("score", KeptScore));

const Places = earwormsPlugin.table("places", {
	version: 1,
	columns: { song: str(), workspace: WorkspaceId, thing: ThingId },
	key: ["song"],
});

const Books = earwormsPlugin.table("songbook", {
	version: 1,
	columns: { one: str(), workspace: WorkspaceId },
	key: ["one"],
});

const ONE = "songbook";

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(EarwormsStore, (_params, self) => {
		const bound = self.table(Bound);
		const heads = self.table(Heads);
		const steps = self.table(Steps);
		const places = self.table(Places);
		const books = self.table(Books);

		type In = Tx;
		type Head = { song: string; revision: string; score: Score; undo: number; redo: number };

		const ends = async (tx: In, { song, undo, redo }: Head): Promise<Ends> => {
			const end = async (way: string, n: number) => {
				const row = n === 0 ? undefined : await tx.get(steps, { song, way, n });
				return row === undefined ? null : { label: row.label, score: row.score };
			};
			return { undo: await end("undo", undo), redo: await end("redo", redo) };
		};
		/** A step onto `way`, the oldest let go past `STEPS_MAX`; its number. */
		const push = (tx: In, song: string, way: "undo" | "redo", count: number, step: Step): number => {
			const n = count + 1;
			tx.put(steps, { song, way, n, ...step });
			if (n > STEPS_MAX) tx.delete(steps, { song, way, n: n - STEPS_MAX });
			return n;
		};
		const advance = async (
			tx: In,
			head: Head,
			{ revision, score, label }: { revision: string; score: Score; label: string },
		) => {
			for (let n = 1; n <= head.redo; n++) tx.delete(steps, { song: head.song, way: "redo", n });
			const undo = push(tx, head.song, "undo", head.undo, { label, score: head.score });
			const next = { song: head.song, revision, score, undo, redo: 0 };
			tx.put(heads, next);
			return ends(tx, next);
		};
		const move = (
			{ song, revision, score: text, label }: Static<typeof Labelled>,
			ctx: Parameters<typeof self.tx>[1],
		) =>
			self.tx(async (tx) => {
				const score = unpacked(text);
				const head = await tx.get(heads, { song });
				if (head === undefined) {
					const first = { song, revision, score, undo: 0, redo: 0 };
					tx.put(heads, first);
					return ends(tx, first);
				}
				if (head.revision === revision) return ends(tx, head);
				return advance(tx, head, { revision, score, label });
			}, ctx);

		return {
			bind: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(bound, row);
					return null;
				}, ctx),
			unbind: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(bound, { thing });
					return null;
				}, ctx),
			boundTo: ({ thing }, ctx) => self.tx(async (tx) => (await tx.get(bound, { thing }))?.song ?? null, ctx),
			seen: move,
			did: move,
			stepped: ({ song, revision, score: text, from }, ctx) =>
				self.tx(async (tx) => {
					const score = unpacked(text);
					const head = (await tx.get(heads, { song }))!; // `seen` kept it before the step was offered
					const taken = (await tx.get(steps, { song, way: from, n: head[from] }))!;
					tx.delete(steps, { song, way: from, n: head[from] });
					const to = from === "undo" ? "redo" : "undo";
					const n = push(tx, song, to, head[to], { label: taken.label, score: head.score });
					const next: Head = { ...head, revision, score, [from]: head[from] - 1, [to]: n };
					tx.put(heads, next);
					return ends(tx, next);
				}, ctx),
			place: ({ song }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(places, { song });
					return row === undefined ? null : { workspace: row.workspace, thing: row.thing };
				}, ctx),
			setPlace: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(places, row);
					return null;
				}, ctx),
			songbook: (_args, ctx) => self.tx(async (tx) => (await tx.get(books, { one: ONE }))?.workspace ?? null, ctx),
			setSongbook: ({ workspace }, ctx) =>
				self.tx(async (tx) => {
					tx.put(books, { one: ONE, workspace });
					return null;
				}, ctx),
		};
	});
}
