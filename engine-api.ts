// Earworms' own HTTP API, as the server facet speaks it: never its files. The answers keep only the fields this plugin
// knows, so a newer engine's extra ones never break a schema.

import type { Static } from "@earendil-works/pi-roam/v1";
import type { About, Full, FullAsk, LibrarySong, Score, Shelf, Song } from "./contract.ts";

const ANSWER_MS = 20_000;
/** A long recording takes a while to listen to. */
const LISTEN_MS = 180_000;

export type Ready = Extract<Song, { kind: "ready" }>;

/** The engine refused or failed a request it answered. */
export class EngineError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/** The engine's address: `EARWORMS_URL`, else Earworms' own default. */
export function engineUrl(): string {
	return (process.env.EARWORMS_URL ?? "http://127.0.0.1:4177").replace(/\/+$/, "");
}

/** `fetch` throws a `TypeError` when nothing answers. */
export function isUnreachable(error: unknown): boolean {
	return error instanceof TypeError;
}

async function request(
	url: string,
	verb: "GET" | "PUT" | "POST",
	path: string,
	body?: object | Uint8Array<ArrayBuffer>,
	ms = ANSWER_MS,
): Promise<unknown> {
	const answer = await fetch(url + path, {
		method: verb,
		headers: {
			"X-Earworms": "local",
			"Content-Type": body instanceof Uint8Array ? "application/octet-stream" : "application/json",
		},
		signal: AbortSignal.timeout(ms),
		...(body === undefined ? {} : { body: body instanceof Uint8Array ? body : JSON.stringify(body) }),
	});
	if (answer.ok) return answer.json();
	const said = (await answer.json().catch(() => undefined)) as { detail?: unknown } | undefined;
	throw new EngineError(answer.status, typeof said?.detail === "string" ? said.detail : `status ${answer.status}`);
}

export async function revisionOf(url: string, song: string): Promise<string> {
	return (await request(url, "GET", `/api/revision?song=${song}`)) as string;
}

export async function songOf(url: string, song: string): Promise<Ready> {
	return ready(url, song, await request(url, "GET", `/api/score?song=${song}`));
}

export async function putScore(url: string, song: string, revision: string, score: Score): Promise<Ready> {
	return ready(url, song, await request(url, "PUT", `/api/score?song=${song}`, { revision, score }));
}

export async function redraft(
	url: string,
	song: string,
	args: { readonly revision: string; readonly bpm?: number; readonly pickup?: number },
): Promise<Ready> {
	return ready(url, song, await request(url, "POST", `/api/songs/${song}/redraft`, args, LISTEN_MS));
}

export async function newSong(
	url: string,
	args: { readonly title?: string; readonly note?: string; readonly version_of?: string },
): Promise<string> {
	return ((await request(url, "POST", "/api/songs", args)) as { song: string }).song;
}

export async function shelve(url: string, song: string, shelved: boolean): Promise<void> {
	await request(url, "POST", `/api/songs/${song}/shelf`, { shelved });
}

type TakenIn = { song: string; title: string; known: boolean };

export async function importRecording(
	url: string,
	name: string,
	recorded: number | null,
	data: Uint8Array<ArrayBuffer>,
): Promise<TakenIn> {
	const about = new URLSearchParams({ name, ...(recorded === null ? {} : { recorded: String(recorded) }) });
	return takenIn(await request(url, "POST", `/api/import?${about}`, data, LISTEN_MS));
}

export async function importWaiting(url: string, id: string): Promise<TakenIn> {
	return takenIn(await request(url, "POST", `/api/waiting/${encodeURIComponent(id)}/import`, {}, LISTEN_MS));
}

function takenIn(answer: unknown): TakenIn {
	const { song, title, known } = answer as TakenIn;
	return { song, title, known };
}

export async function fullOf(url: string, song: string): Promise<Full> {
	return full(await request(url, "GET", `/api/songs/${song}/full`));
}

export async function orderFull(url: string, song: string, options: readonly FullAsk[]) {
	const answer = await request(url, "POST", `/api/songs/${song}/full`, { options });
	return { made: (answer as { made: string[] }).made, full: full(answer) };
}

export async function actFull(url: string, song: string, option: string, act: "stop" | "again"): Promise<Full> {
	return full(await request(url, "POST", `/api/songs/${song}/full/${option}/${act}`, {}));
}

export async function staffFull(url: string, song: string, option: string, title: string): Promise<string> {
	return ((await request(url, "POST", `/api/songs/${song}/full-staff/${option}`, { title })) as { song: string }).song;
}

function full(answer: unknown): Full {
	const { maker, options } = answer as Full;
	return {
		maker,
		options: options.map((o) => ({
			id: o.id,
			name: o.name,
			style: o.style,
			key: o.key,
			bpm: o.bpm,
			seconds: o.seconds,
			status: o.status,
			progress: o.progress,
			left: o.left,
			error: o.error,
			kept: o.kept,
			chance: o.chance,
			rating: o.rating,
			note: o.note,
			parts: o.parts.map(({ part, name, bars, at, source, words, chords }) => ({
				part,
				name,
				bars,
				at,
				source,
				words,
				chords,
			})),
		})),
	};
}

/** A recording's WAV, base64; `undefined` for one the engine doesn't have. */
export async function takeOf(url: string, audio: string): Promise<string | undefined> {
	const answer = await fetch(`${url}/api/audio/${audio}`, { signal: AbortSignal.timeout(ANSWER_MS) });
	return answer.ok ? Buffer.from(await answer.arrayBuffer()).toString("base64") : undefined;
}

export async function shelfOf(url: string): Promise<Extract<Shelf, { kind: "ready" }>> {
	const [songs, inbox] = await Promise.all([
		request(url, "GET", "/api/songs") as Promise<(LibrarySong & { recorded: number | null })[]>,
		request(url, "GET", "/api/waiting") as Promise<{
			inbox: string;
			places: Extract<Shelf, { kind: "ready" }>["places"];
			waiting: Extract<Shelf, { kind: "ready" }>["waiting"];
		}>,
	]);
	return {
		kind: "ready",
		url,
		songs: songs.map((row) => ({
			song: row.song,
			title: row.title,
			bpm: row.bpm,
			bars: row.bars,
			voices: row.voices,
			words: row.words,
			note: row.note,
			heard: row.heard,
			source: row.source,
			made: row.recorded ?? row.made,
			changed: row.changed,
			shelved: row.shelved,
			version_of: row.version_of,
		})),
		waiting: inbox.waiting.map(({ id, name, place, recorded }) => ({ id, name, place, recorded })),
		inbox: inbox.inbox,
		places: { inbox: inbox.places.inbox, voice_memos: inbox.places.voice_memos },
	};
}

function ready(url: string, song: string, answer: unknown): Ready {
	const { revision, score, svg, about } = answer as {
		revision: string;
		score: Score;
		svg: string;
		about: Omit<Static<typeof About>, "recording"> & { audio: string | null };
	};
	return {
		kind: "ready",
		url,
		song,
		revision,
		svg,
		score,
		about: {
			source: about.source,
			recording: about.audio !== null,
			heard: about.heard,
			note: about.note,
			version_of: about.version_of,
		},
	};
}
