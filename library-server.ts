// The owner's library on the server: the engine's list of songs and waiting recordings, followed every few seconds while
// someone looks, and the way from a song to a session of its own. Songs' sessions live in one project, the songbook, made
// with the first of them; an archived or deleted one is made anew when its song is opened again.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	type FacetHost,
	type FolderPath,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type Static,
	sessionOf,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { admitOwner, makeThing, makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Library, type Opened, Shelf, SongKind } from "./contract.ts";
import {
	engineUrl,
	importRecording,
	importWaiting,
	isUnreachable,
	newSong,
	shelfOf,
	shelve,
	songOf,
	takeOf,
} from "./engine-api.ts";
import { EXTRAPOLATE, yolo } from "./partner.ts";
import { earwormsPlugin } from "./plugin.ts";
import { missing, refusal, refused } from "./song-server.ts";
import { EarwormsStore } from "./store.ts";

const POLL_MS = 3_000;
/** The engine's own bound on a recording, in bytes. */
const RECORDING_MAX = 150_000_000;
/** An upload that stopped halfway is let go after this long. */
const UPLOAD_MS = 10 * 60_000;

/** The engine's shelf, one follower for every page that shows it. */
const Follower = earwormsPlugin.local("shelf", { version: 1, params: {}, members: { shelf: Shelf } });

export function serveLibrary(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Follower, (_params, self) => {
		const url = engineUrl();
		const shelf = self.writable<Shelf>({ kind: "connecting" });
		let said = "";
		let ended = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			try {
				const next = await shelfOf(url).catch((error: unknown): Shelf => {
					if (isUnreachable(error)) return { kind: "offline", url };
					throw error;
				});
				const text = JSON.stringify(next);
				if (!ended && text !== said) {
					said = text;
					shelf.set(next);
				}
			} catch (error) {
				if (!ended) reportError("earworms: following the library", error, BACKGROUND_CONTEXT);
			}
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
		return { shelf: self.derive([shelf], ([value]) => value) };
	});

	/** Openings run one at a time: two presses make one session. */
	let opening: Promise<unknown> = Promise.resolve();
	const uploads = new Map<string, { parts: Buffer[]; bytes: number; at: number }>();

	host.serve(
		Library,
		(_params, _principal, _admitted, self) => {
			const url = engineUrl();
			const store = self.get(EarwormsStore, {});
			const things = self.get(Things, {});
			const runtime = self.registry(ServerRuntime);
			const opened = (song: string, ctx: Ctx<PiRoamPrincipal>) => {
				const { person } = personOf(ctx);
				const turn = opening.then(() => openSong({ url, song, person, store, things }, ctx));
				opening = turn.catch(() => undefined);
				return turn;
			};
			/** Opens a song and says `text` to its agent, as the person who pressed for it, from their own signed-in call. */
			const told = async (song: string, text: string, requestId: string, ctx: Ctx<PiRoamPrincipal>) => {
				const { person, name } = personOf(ctx);
				const place = await opened(song, ctx);
				await runtime.value.host.root(
					async (root) =>
						(await root.get(SessionControl, { session: sessionOf(place.workspace) })).send(
							{
								text,
								author: { kind: "person", person, name },
								requestId: `${song}:${requestId}`,
								whenBusy: "followUp",
							},
							root,
						),
					ctx,
				);
				return place;
			};
			return {
				shelf: self.get(Follower, {}).shelf,
				scrap: async ({ text }) => {
					const title = text.trim().split("\n")[0]!.slice(0, 96) || "Untitled";
					return { song: await newSong(url, { title, note: text.trim() }).catch(refusal) };
				},
				add: async ({ upload, name, recorded, data, last }) => {
					const now = Date.now();
					for (const [key, { at }] of uploads) if (now - at > UPLOAD_MS) uploads.delete(key);
					const held = uploads.get(upload) ?? { parts: [], bytes: 0, at: now };
					const part = Buffer.from(data, "base64");
					held.parts.push(part);
					held.bytes += part.length;
					held.at = now;
					if (held.bytes > RECORDING_MAX) {
						uploads.delete(upload);
						throw refused("use a recording smaller than 150 MB");
					}
					if (!last) {
						uploads.set(upload, held);
						return null;
					}
					uploads.delete(upload);
					return importRecording(url, name, recorded, new Uint8Array(Buffer.concat(held.parts))).catch(refusal);
				},
				bring: ({ id }) => importWaiting(url, id).catch(refusal),
				shelve: async ({ song, shelved }) => {
					await shelve(url, song, shelved).catch(refusal);
					return null;
				},
				score: async ({ song }) => (await songOf(url, song).catch(refusal)).score,
				take: async ({ audio }) => (await takeOf(url, audio)) ?? missing(audio),
				open: ({ song }, ctx) => opened(song, ctx),
				extrapolate: ({ song, requestId }, ctx) => told(song, EXTRAPOLATE, requestId, ctx),
				yolo: ({ song, steer, requestId }, ctx) => told(song, yolo(steer), requestId, ctx),
			};
		},
		{ admit: admitOwner },
	);
}

function personOf(ctx: Ctx<PiRoamPrincipal>): { person: PersonId; name: string } {
	if (ctx.principal?.kind !== "person") throw invalid("args", "earworms: only a person opens a song");
	return { person: ctx.principal.person, name: ctx.principal.name };
}

/** The session song `song` is worked on in, with the song in it, made for `person` when there is none (any more). */
async function openSong(
	{
		url,
		song,
		person,
		store,
		things,
	}: {
		readonly url: string;
		readonly song: string;
		readonly person: PersonId;
		readonly store: Reference<typeof EarwormsStore>;
		readonly things: Reference<typeof Things>;
	},
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Static<typeof Opened>> {
	const { score } = await songOf(url, song).catch(refusal);
	const by = { kind: "person", person } as const;
	const live = async (workspace: Static<typeof Opened>["workspace"]) =>
		(await things.archivedOf({ workspaces: [workspace] }, ctx)).some((row) => !row.archived);
	const known = await store.place({ song }, ctx);
	if (known !== null && (await live(known.workspace))) return known;
	let songbook = await store.songbook({}, ctx);
	if (songbook === null || !(await live(songbook))) {
		const shelf = await shelfOf(url).catch(refusal);
		// The inbox folder is there: the engine makes it as it starts.
		const input = { folder: shelf.inbox as FolderPath };
		const pi = await things.pi({}, ctx);
		songbook = (await makeWorkspace(things, Project, { workspace: pi, name: "Songbook", input, by }, ctx)).workspace;
		await store.setSongbook({ workspace: songbook }, ctx);
	}
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{ workspace: songbook, name: score.title, input: {}, by },
		ctx,
	);
	const { thing } = await makeThing(things, SongKind, { workspace, name: score.title, input: { song }, by }, ctx);
	await store.setPlace({ song, workspace, thing }, ctx);
	return { workspace, thing };
}
