// The link to the Earworms engine (`EarwormsEngine`), one per Pi however many scores show it. It speaks the engine's own
// HTTP API and never touches its files. While anyone holds it, it asks for the engine's revision every second, so an edit
// made in Earworms' own page shows here too, and it keeps the undo history (one row, so it outlives a restart). An edit
// from elsewhere joins the history as a step like any other. Everything that reads and then writes runs one at a time
// (`inTurn`); a write names the revision it read, so the engine refuses one that would undo somebody's edit (409).

import {
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	type FacetHost,
	invalid,
	json,
	method,
	obj,
	type PiRoamPrincipal,
	reportError,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { Done, EditArgs, History, Score, Song } from "./contract.ts";
import { messages } from "./messages.ts";
import { EditRefused, edited } from "./music.ts";
import { earwormsPlugin } from "./plugin.ts";

export const EarwormsEngine = earwormsPlugin.local("engine", {
	version: 1,
	params: {},
	members: {
		song: Song,
		history: History,
		look: method(obj({}), Song),
		take: method(obj({ audio: str() }), str()),
		edit: method(EditArgs, Done),
		undo: method(obj({}), Done),
		redo: method(obj({}), Done),
	},
});

/** A step back or forward: what to call it and the score to return to. */
const Step = obj({ label: str(), score: Score });
type Step = Static<typeof Step>;

/** The history: the score as this plugin last knew it, and the steps either way, the newest last. */
const Steps = obj({ revision: str(), score: Score, undo: arr(Step), redo: arr(Step) });
type Steps = Static<typeof Steps>;

const Rows = earwormsPlugin.table("history", {
	version: 1,
	columns: { url: str(), steps: json(Steps, { version: 1 }) },
	key: ["url"],
});

const STEPS_MAX = 100;
const POLL_MS = 1_000;
const ANSWER_MS = 15_000;
/** The label of a step this plugin didn't make. */
const ELSEWHERE = "edit made in Earworms";

type Ready = Extract<Song, { kind: "ready" }>;

/** The engine refused or failed a request it answered. */
class EngineError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/** The engine's address: `EARWORMS_URL`, else Earworms' own default. */
function engineUrl(): string {
	return (process.env.EARWORMS_URL ?? "http://127.0.0.1:4177").replace(/\/+$/, "");
}

/** Serves `EarwormsEngine` on `host`. */
export function serveEngine(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(EarwormsEngine, (_params, self) => {
		const url = engineUrl();
		const rows = self.table(Rows);
		const song = self.writable<Song>({ kind: "connecting" });
		const history = self.writable<History>({ undo: null, redo: null });
		let ended = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let last: Promise<unknown> = Promise.resolve();

		function inTurn<T>(work: () => Promise<T>): Promise<T> {
			const turn = last.then(work, work);
			last = turn.catch(() => undefined);
			return turn;
		}

		/** Shows `next` and the history's ends; keeps the shown song when it is the same revision. */
		const show = (next: Song, steps?: Steps) => {
			if (ended) return;
			const now = song.value;
			const same =
				next.kind === now.kind &&
				(next.kind !== "ready" || (now.kind === "ready" && next.revision === now.revision));
			if (!same) song.set(next);
			if (steps === undefined) return;
			const ends = { undo: steps.undo.at(-1)?.label ?? null, redo: steps.redo.at(-1)?.label ?? null };
			if (ends.undo !== history.value.undo || ends.redo !== history.value.redo) history.set(ends);
		};

		const steps = (ctx: Ctx<PiRoamPrincipal> | typeof BACKGROUND_CONTEXT) =>
			self.tx(async (tx) => (await tx.get(rows, { url }))?.steps, ctx);
		const keep = (next: Steps, ctx: Ctx<PiRoamPrincipal> | typeof BACKGROUND_CONTEXT) =>
			self.tx(async (tx) => {
				tx.put(rows, { url, steps: next });
				return null;
			}, ctx);

		/** Asks the engine what it has now, and takes in an edit made elsewhere. In turn only. */
		const sync = async (): Promise<Song> => {
			try {
				const now = song.value;
				if (now.kind === "ready" && (await request(url, "GET", "/api/revision")) === now.revision) return now;
				const ready = readyOf(url, await request(url, "GET", "/api/score"));
				const known = await steps(BACKGROUND_CONTEXT);
				const next: Steps =
					known === undefined
						? { revision: ready.revision, score: ready.score, undo: [], redo: [] }
						: known.revision === ready.revision
							? known
							: {
									revision: ready.revision,
									score: ready.score,
									undo: [...known.undo, { label: ELSEWHERE, score: known.score }].slice(-STEPS_MAX),
									redo: [],
								};
				if (next !== known) await keep(next, BACKGROUND_CONTEXT);
				show(ready, next);
				return ready;
			} catch (error) {
				// No answer at all is an engine that isn't running, which is no error; an answer it can't be right to show is.
				if (!isUnreachable(error)) throw error;
				const offline: Song = { kind: "offline", url };
				show(offline);
				return offline;
			}
		};

		/** The score as the engine has it now, or a refusal while it isn't running. */
		const current = async (): Promise<Ready> => {
			const now = await sync();
			if (now.kind === "ready") return now;
			throw invalid(
				"args",
				`earworms: the engine isn't running at ${url}; ask the person to open Earworms.command`,
				{
					message: messages.message("unreachable"),
				},
			);
		};

		/** Writes `score` over `before` and keeps the history `after` makes of it. */
		const write = async (before: Ready, score: Score, after: (known: Steps) => Pick<Steps, "undo" | "redo">) => {
			const answer = await request(url, "PUT", "/api/score", { revision: before.revision, score }).catch(refusal);
			const ready = readyOf(url, answer);
			if (ready.revision === before.revision) return ready;
			const known = (await steps(BACKGROUND_CONTEXT))!; // `current` kept it
			const next = { revision: ready.revision, score: ready.score, ...after(known) };
			// The engine has the edit: the history follows it even when the caller has gone.
			await keep(next, BACKGROUND_CONTEXT);
			show(ready, next);
			return ready;
		};

		/** One step back (`undo`) or forward (`redo`). */
		const step = (from: "undo" | "redo") =>
			inTurn(async () => {
				const now = await current();
				const known = (await steps(BACKGROUND_CONTEXT))!;
				const target = known[from].at(-1);
				if (target === undefined) return { did: null, revision: now.revision };
				const to = from === "undo" ? "redo" : "undo";
				const back: Step = { label: target.label, score: now.score };
				const ready = await write(now, target.score, (kept) => ({
					undo: kept.undo,
					redo: kept.redo,
					[from]: kept[from].slice(0, -1),
					[to]: [...kept[to], back].slice(-STEPS_MAX),
				}));
				return { did: target.label, revision: ready.revision };
			});

		const poll = async () => {
			await inTurn(sync).catch((error: unknown) => {
				if (!ended) reportError("earworms: following the engine", error, BACKGROUND_CONTEXT);
			});
			if (!ended) timer = setTimeout(poll, POLL_MS);
		};
		self.open(
			async () => {
				timer = setTimeout(poll, 0);
				return null;
			},
			() => {
				ended = true;
				clearTimeout(timer);
			},
		);

		return {
			song: self.derive([song], ([value]) => value),
			history: self.derive([history], ([value]) => value),
			look: () => inTurn(sync),
			take: async ({ audio }) => {
				const answer = await fetch(`${url}/api/audio/${audio}`, { signal: AbortSignal.timeout(ANSWER_MS) });
				if (!answer.ok) throw invalid("args", `earworms: no take ${audio}`);
				return Buffer.from(await answer.arrayBuffer()).toString("base64");
			},
			edit: ({ revision, label, ops }) =>
				inTurn(async () => {
					const now = await current();
					if (now.revision !== revision) throw stale();
					let score: Score;
					try {
						score = edited(now.score, ops);
					} catch (error) {
						throw error instanceof EditRefused ? refused(error.message) : error;
					}
					const ready = await write(now, score, (known) => ({
						undo: [...known.undo, { label, score: now.score }].slice(-STEPS_MAX),
						redo: [],
					}));
					return { did: ready.revision === now.revision ? null : label, revision: ready.revision };
				}),
			undo: () => step("undo"),
			redo: () => step("redo"),
		};
	});
}

/** One request to the engine: its JSON answer, or an `EngineError` with its words. */
async function request(url: string, verb: "GET" | "PUT", path: string, body?: object): Promise<unknown> {
	const answer = await fetch(url + path, {
		method: verb,
		headers: { "X-Earworms": "local", "Content-Type": "application/json" },
		signal: AbortSignal.timeout(ANSWER_MS),
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	if (answer.ok) return answer.json();
	const said = (await answer.json().catch(() => undefined)) as { detail?: unknown } | undefined;
	throw new EngineError(answer.status, typeof said?.detail === "string" ? said.detail : `status ${answer.status}`);
}

/** `fetch` throws a `TypeError` when nothing answers. */
function isUnreachable(error: unknown): boolean {
	return error instanceof TypeError;
}

/** The engine's `{ revision, score, svg }` as a ready song: only the fields this kind knows. */
function readyOf(url: string, answer: unknown): Ready {
	const { revision, score, svg } = answer as { revision: string; score: Score; svg: string };
	const parts = score.parts.map(({ clef, name, audio, notes }) => ({
		clef,
		name,
		audio,
		notes: notes.map(({ pitch, start, length, word }) => ({ pitch, start, length, word })),
	}));
	return { kind: "ready", url, revision, score: { title: score.title, bpm: score.bpm, parts }, svg };
}

function stale() {
	return invalid("args", "earworms: the score changed since that revision; read it again, then edit", {
		message: messages.message("changed"),
	});
}

function refused(why: string) {
	return invalid("args", `earworms: ${why}`, { message: messages.message("refused", why) });
}

/** What a refused write says: a 409 is somebody else's edit in between. */
function refusal(error: unknown): never {
	if (error instanceof EngineError) throw error.status === 409 ? stale() : refused(error.message);
	throw error;
}
