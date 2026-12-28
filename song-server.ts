// One song thing's link to the engine (`SongLink`): while anyone holds the thing, it asks for its song's revision every
// second, so an edit made in Earworms' own page shows here too. What reads and then writes runs one at a time
// (`inTurn`), whichever thing shows it; a write names the revision it read, so the engine refuses one that would undo somebody's edit (409).

import {
	arr,
	BACKGROUND_CONTEXT,
	type FacetHost,
	invalid,
	method,
	obj,
	oneOf,
	type PiRoamPrincipal,
	reportError,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	Done,
	EditArgs,
	Full,
	FullAsk,
	History,
	OptionId,
	PutArgs,
	packed,
	RedraftArgs,
	type Score,
	Song,
	SongId,
	unpacked,
} from "./contract.ts";
import {
	actFull,
	EngineError,
	engineUrl,
	fullOf,
	isUnreachable,
	newSong,
	orderFull,
	putScore,
	type Ready,
	redraft,
	revisionOf,
	songOf,
	staffFull,
	takeOf,
} from "./engine-api.ts";
import { messages } from "./messages.ts";
import { EditRefused, edited } from "./music.ts";
import { earwormsPlugin } from "./plugin.ts";
import { EarwormsStore, type Ends } from "./store.ts";

export const SongLink = earwormsPlugin.local("song-link", {
	version: 1,
	params: { thing: SongId },
	members: {
		song: Song,
		history: History,
		look: method(obj({}), Song),
		take: method(obj({ audio: str() }), str()),
		edit: method(EditArgs, Done),
		put: method(PutArgs, Done),
		redraft: method(RedraftArgs, Done),
		undo: method(obj({}), Done),
		redo: method(obj({}), Done),
		version: method(obj({ title: str() }), obj({ song: str() })),
		keep: method(obj({}), Done),
		full: method(obj({}), Full),
		orderFull: method(obj({ options: arr(FullAsk) }), obj({ made: arr(OptionId), full: Full })),
		actFull: method(obj({ option: OptionId, act: oneOf("stop", "again") }), Full),
		staffFull: method(obj({ option: OptionId, title: str() }), obj({ song: str() })),
	},
});

const POLL_MS = 1_000;
/** The label of a step this plugin didn't make. */
const ELSEWHERE = "edit made in Earworms";

/** Serves `SongLink` on `host`. */
export function serveSongs(host: FacetHost<PiRoamPrincipal>): void {
	// The newest work on each of the engine's songs: things showing one song take turns, so one's edit is never taken for
	// an edit made elsewhere by another's look.
	const lanes = new Map<string, Promise<unknown>>();
	function inLane<T>(song: string, work: () => Promise<T>): Promise<T> {
		const turn = (lanes.get(song) ?? Promise.resolve()).then(work);
		const settled = turn.catch(() => undefined);
		lanes.set(song, settled);
		void settled.then(() => {
			if (lanes.get(song) === settled) lanes.delete(song);
		});
		return turn;
	}
	host.serve(SongLink, ({ thing }, self) => {
		const url = engineUrl();
		const store = self.get(EarwormsStore, {});
		const song = self.writable<Song>({ kind: "connecting" });
		const history = self.writable<History>({ undo: null, redo: null });
		let id: string | null = null;
		let ended = false;
		let timer: ReturnType<typeof setTimeout> | undefined;

		async function inTurn<T>(work: () => Promise<T>): Promise<T> {
			id ??= await store.boundTo({ thing }, BACKGROUND_CONTEXT);
			return inLane(id ?? thing, work);
		}

		/** Shows `next` and the history's ends; keeps the shown song when it is the same. */
		const show = (next: Song, ends?: Ends) => {
			if (ended) return;
			const now = song.value;
			const same =
				next.kind === now.kind &&
				(next.kind !== "ready" || (now.kind === "ready" && next.revision === now.revision));
			if (!same) song.set(next);
			if (ends === undefined) return;
			const shown = { undo: ends.undo?.label ?? null, redo: ends.redo?.label ?? null };
			if (shown.undo !== history.value.undo || shown.redo !== history.value.redo) history.set(shown);
		};

		/** What the engine has now, an edit made elsewhere taken into the history. In turn only. */
		const sync = async (): Promise<{ now: Song; ends?: Ends }> => {
			try {
				if (id === null) return shown({ kind: "gone" });
				const shownNow = song.value;
				const current =
					shownNow.kind === "ready" && (await revisionOf(url, id)) === shownNow.revision
						? shownNow
						: await songOf(url, id);
				const { revision, score } = current;
				const ends = await store.seen(
					{ song: id, revision, score: packed(score), label: ELSEWHERE },
					BACKGROUND_CONTEXT,
				);
				show(current, ends);
				return { now: current, ends };
			} catch (error) {
				// No answer at all is an engine that isn't running, which is no error.
				if (isUnreachable(error)) return shown({ kind: "offline", url });
				if (error instanceof EngineError && error.status === 404) return shown({ kind: "gone" });
				throw error;
			}
		};
		const shown = (now: Song) => {
			show(now);
			return { now };
		};

		/** The song as the engine has it now, or a refusal while it can't be read. */
		const current = async (): Promise<{ now: Ready; ends: Ends }> => {
			const { now, ends } = await sync();
			if (now.kind === "ready" && ends !== undefined) return { now, ends };
			if (now.kind === "gone") throw refused("this song is no longer in the Earworms library");
			throw invalid(
				"args",
				`earworms: the engine isn't running at ${url}; ask the person to open Earworms.command`,
				{
					message: messages.message("unreachable"),
				},
			);
		};

		/** The engine has the edit: the history follows it even when the caller has gone. */
		const did = async (before: Ready, ready: Ready, label: string) => {
			if (ready.revision === before.revision) return { did: null, revision: ready.revision };
			const { revision, score } = ready;
			show(ready, await store.did({ song: ready.song, revision, score: packed(score), label }, BACKGROUND_CONTEXT));
			return { did: label, revision };
		};

		const step = (from: "undo" | "redo") =>
			inTurn(async () => {
				const { now, ends } = await current();
				const target = ends[from];
				if (target === null) return { did: null, revision: now.revision };
				const ready = await putScore(url, now.song, now.revision, target.score).catch(refusal);
				const { revision, score } = ready;
				show(
					ready,
					await store.stepped({ song: now.song, revision, score: packed(score), from }, BACKGROUND_CONTEXT),
				);
				return { did: target.label, revision };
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
			look: async () => (await inTurn(sync)).now,
			take: async ({ audio }) => (await takeOf(url, audio)) ?? missing(audio),
			edit: ({ revision, label, ops }) =>
				inTurn(async () => {
					const { now } = await current();
					if (now.revision !== revision) throw stale();
					let score: Score;
					try {
						score = edited(now.score, ops);
					} catch (error) {
						throw error instanceof EditRefused ? refused(error.message) : error;
					}
					return did(now, await putScore(url, now.song, revision, score).catch(refusal), label);
				}),
			put: ({ revision, label, score }) =>
				inTurn(async () => {
					const { now } = await current();
					if (now.revision !== revision) throw stale();
					return did(now, await putScore(url, now.song, revision, unpacked(score)).catch(refusal), label);
				}),
			redraft: ({ revision, ...how }) =>
				inTurn(async () => {
					const { now } = await current();
					if (now.revision !== revision) throw stale();
					const ready = await redraft(url, now.song, { revision, ...how }).catch(refusal);
					return did(now, ready, `draft the recording at ${ready.score.bpm}`);
				}),
			undo: () => step("undo"),
			redo: () => step("redo"),
			version: ({ title }) =>
				inTurn(async () => {
					const { now } = await current();
					return { song: await newSong(url, { title, version_of: now.song }).catch(refusal) };
				}),
			keep: () =>
				inTurn(async () => {
					const { now } = await current();
					const home = now.about.version_of;
					if (home === null) throw refused("this isn't a version of another song");
					return inLane(home, () => keepAs(home, now));
				}),
			full: async () => fullOf(url, (await inTurn(current)).now.song).catch(refusal),
			orderFull: async ({ options }) => orderFull(url, (await inTurn(current)).now.song, options).catch(refusal),
			actFull: async ({ option, act }) => actFull(url, (await inTurn(current)).now.song, option, act).catch(refusal),
			staffFull: async ({ option, title }) => ({
				song: await staffFull(url, (await inTurn(current)).now.song, option, title).catch(refusal),
			}),
		};

		/** Song `home` as `now` is, but for its name. */
		async function keepAs(home: string, now: Ready) {
			const before = await songOf(url, home).catch(refusal);
			await store.seen(
				{ song: home, revision: before.revision, score: packed(before.score), label: ELSEWHERE },
				BACKGROUND_CONTEXT,
			);
			const score = { ...now.score, title: before.score.title };
			const { revision, score: kept } = await putScore(url, home, before.revision, score).catch(refusal);
			if (revision === before.revision) return { did: null, revision };
			const label = `keep “${now.score.title}”`.slice(0, 80);
			await store.did({ song: home, revision, score: packed(kept), label }, BACKGROUND_CONTEXT);
			return { did: label, revision };
		}
	});
}

export function missing(audio: string): never {
	throw invalid("args", `earworms: no recording ${audio}`);
}

function stale() {
	return invalid("args", "earworms: the song changed since that revision; read it again, then edit", {
		message: messages.message("changed"),
	});
}

export function refused(why: string) {
	return invalid("args", `earworms: ${why}`, { message: messages.message("refused", why) });
}

/** What a refused request says: a 409 is somebody else's edit in between. */
export function refusal(error: unknown): never {
	if (error instanceof EngineError) throw error.status === 409 ? stale() : refused(error.message);
	if (isUnreachable(error)) {
		throw invalid("args", "earworms: the engine isn't running", { message: messages.message("unreachable") });
	}
	throw error;
}
