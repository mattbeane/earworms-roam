// The Earworms app at Home: one place to dump whatever is in your head (sung, recorded, typed), and every song and scrap
// that came of it. A scrap opens in a session of its own, or goes straight to the agent to be taken three ways
// (Extrapolate). What it lists is the engine's library, followed while it shows.

import { Button, Input, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ErrorLine, NotAvailable, useAction, useHeld, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type DragEvent, memo, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Library, type LibrarySong, type Opened, type Shelf } from "./contract.ts";
import { EngineFrame, showsEngine } from "./engine-frame.tsx";
import styles from "./library.module.css";
import { messages } from "./messages.ts";
import { Player } from "./player.ts";
import { useSinging } from "./singing.ts";
import { type Recording, uploaded } from "./upload.ts";

const PARAMS = {};
const READ = ["shelf"] as const;

export function LibraryApp() {
	const hold = useHeld(Library, PARAMS, READ);
	const { t } = useMessages(messages);
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.notice}>{t("connecting")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return <Whole library={hold.held.plain} shelf={hold.held.data.shelf} />;
	}
}

type Calls = Extract<ReturnType<typeof useHeld<typeof Library, typeof READ>>, { kind: "ready" }>["held"]["plain"];

/** Earworms' own page where it can be shown, and this plugin's library elsewhere. */
function Whole({ library, shelf }: { readonly library: Calls; readonly shelf: Shelf }) {
	const [url, setUrl] = useState<string | undefined>();
	// Once shown it stays, whatever the engine does: the page says itself when it lost it, and comes back with it.
	if (shelf.kind === "ready" && url === undefined && showsEngine()) setUrl(shelf.url);
	return url === undefined ? <Dump library={library} shelf={shelf} /> : <EngineFrame place="app" url={url} />;
}

function Dump({ library, shelf }: { readonly library: Calls; readonly shelf: Shelf }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction(library);
	const [busy, setBusy] = useState<string | undefined>();
	const [problems, setProblems] = useState<readonly string[]>([]);
	const [over, setOver] = useState(false);
	const [line, setLine] = useState("");
	const files = useRef<HTMLInputElement>(null);
	const working = busy !== undefined;

	/** Takes things in one after another, saying which; one that fails is named, and the rest still come in. */
	const takeIn = async <T,>(
		items: readonly T[],
		nameOf: (item: T) => string,
		take: (item: T) => Promise<string | undefined>,
	) => {
		if (working) return;
		const failed: string[] = [];
		setProblems([]);
		for (const [i, item] of items.entries()) {
			setBusy(t("listening", nameOf(item), i + 1, items.length));
			const why = await take(item);
			if (why !== undefined) failed.push(t("failed", nameOf(item), why));
		}
		setBusy(undefined);
		setProblems(failed);
	};
	const addRecordings = (recordings: readonly Recording[]) =>
		takeIn(
			recordings,
			({ name }) => name,
			(recording) =>
				uploaded(recording, async (piece) => {
					const result = await action.overlap((ctx) => library.add(piece, ctx));
					return result.kind === "failed" ? result.error : undefined;
				}),
		);
	const singing = useSinging((blob) => {
		const when = new Date();
		const name = t("sungName", when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }));
		const kind = blob.type.includes("mp4") ? "m4a" : "webm";
		// A name with no slash or colon: it is a file's.
		void addRecordings([
			{ name: `${name.replaceAll(/[/:]/g, ".")}.${kind}`, recorded: when.getTime() / 1000, data: blob },
		]);
	});
	const fromFiles = (list: FileList | null) => {
		const recordings = [...(list ?? [])]
			.filter(
				({ type, name }) =>
					/^(audio|video)\//.test(type) || /\.(m4a|qta|mp3|wav|aiff?|caf|flac|webm|ogg|aac)$/i.test(name),
			)
			.map((file) => ({ name: file.name, recorded: file.lastModified / 1000, data: file }));
		if (recordings.length > 0) void addRecordings(recordings);
	};
	const addLine = async () => {
		const text = line.trim();
		if (text === "") return;
		const added = await action.run((ctx) => library.scrap({ text }, ctx));
		if (added.kind === "done") setLine("");
	};
	const dropped = (event: DragEvent) => {
		event.preventDefault();
		setOver(false);
		fromFiles(event.dataTransfer.files);
	};
	const goTo = ({ workspace, thing }: Static<typeof Opened>) =>
		// Its session in the coding app, the song beside the conversation.
		links.open({ kind: "workspace", workspace }, { kind: "app", app: CodingApp, piece: ["~thing", thing] });

	return (
		<main
			className={styles.page}
			data-earworms-library={shelf.kind}
			data-over={over || undefined}
			onDragLeave={(event) => {
				if (event.currentTarget === event.target) setOver(false);
			}}
			onDragOver={(event) => {
				event.preventDefault();
				setOver(true);
			}}
			onDrop={dropped}
		>
			<section className={styles.dump}>
				<h1 className={styles.title}>{t("dumpTitle")}</h1>
				<Text className={styles.soft}>{t("dumpHint")}</Text>
				<div className={styles.row}>
					{singing.seconds === undefined ? (
						<Button disabled={working || shelf.kind !== "ready"} onClick={singing.start}>
							{t("sing")}
						</Button>
					) : (
						<>
							<Button onClick={singing.done}>{t("singing", singing.seconds)}</Button>
							<Button hierarchy="tertiary" onClick={singing.cancel}>
								{t("cancel")}
							</Button>
						</>
					)}
					<Button
						disabled={working || shelf.kind !== "ready"}
						hierarchy="secondary"
						onClick={() => files.current?.click()}
					>
						{t("addFiles")}
					</Button>
					<input
						accept="audio/*,.m4a,.qta,.caf"
						aria-label={t("addFiles")}
						className={styles.files}
						multiple
						onChange={(event) => {
							fromFiles(event.currentTarget.files);
							event.currentTarget.value = "";
						}}
						ref={files}
						tabIndex={-1}
						type="file"
					/>
				</div>
				<form
					className={styles.row}
					onSubmit={(event) => {
						event.preventDefault();
						void addLine();
					}}
				>
					<Input
						aria-label={t("scrapPlaceholder")}
						className={styles.line}
						onChange={(event) => setLine(event.currentTarget.value)}
						placeholder={t("scrapPlaceholder")}
						value={line}
					/>
					<Button
						disabled={line.trim() === "" || shelf.kind !== "ready"}
						hierarchy="secondary"
						pending={action.pending}
						type="submit"
					>
						{t("addScrap")}
					</Button>
				</form>
				{busy === undefined ? null : (
					<Text aria-live="polite" className={styles.soft}>
						{busy}
					</Text>
				)}
				<ErrorLine text={singing.blocked ? t("noMicrophone") : action.error} />
				{problems.map((problem) => (
					<ErrorLine key={problem} text={problem} />
				))}
				{shelf.kind === "ready" ? (
					<Waiting
						disabled={working}
						onBring={() =>
							takeIn(
								shelf.waiting,
								({ name }) => name,
								async ({ id }) => {
									const result = await action.overlap((ctx) => library.bring({ id }, ctx));
									return result.kind === "failed" ? result.error : undefined;
								},
							)
						}
						shelf={shelf}
					/>
				) : null}
			</section>
			{shelf.kind === "ready" ? (
				<Songs library={library} onOpened={goTo} songs={shelf.songs} />
			) : (
				<Text className={styles.notice}>
					{shelf.kind === "offline" ? t("offline", shelf.url) : t("connecting")}
				</Text>
			)}
		</main>
	);
}

/** The recordings waiting on this Mac, and how to get more here. */
function Waiting(props: {
	readonly shelf: Extract<Shelf, { kind: "ready" }>;
	readonly disabled: boolean;
	readonly onBring: () => void;
}) {
	const { t } = useMessages(messages);
	const { waiting, places, inbox } = props.shelf;
	return (
		<>
			{waiting.length === 0 ? null : (
				<div className={styles.row} data-earworms-waiting={waiting.length}>
					<Text>{t("waiting", waiting.length)}</Text>
					<Button disabled={props.disabled} hierarchy="secondary" onClick={props.onBring}>
						{t("bringAll")}
					</Button>
				</div>
			)}
			{places.voice_memos === "ready" ? null : (
				<details className={styles.soft}>
					<summary>Voice Memos</summary>
					<p>{t("inboxHint", inbox)}</p>
					{places.voice_memos === "blocked" ? <p>{t("memosBlocked")}</p> : null}
				</details>
			)}
		</>
	);
}

/** Every song, each with its versions under it, and the shelf below when asked for. */
function Songs(props: {
	readonly songs: readonly LibrarySong[];
	readonly library: Calls;
	readonly onOpened: (place: Static<typeof Opened>) => void;
}) {
	const { library, songs, onOpened } = props;
	const { t } = useMessages(messages);
	const [shelfShown, setShelfShown] = useState(false);
	const action = useAction(library);
	const [playing, setPlaying] = useState<string | undefined>();
	const [problem, setProblem] = useState<string | undefined>();
	const player = useRef<Player | undefined>(undefined);
	const take = useEffectEvent(async (audio: string) => {
		const answer = await action.overlap((ctx) => library.take({ audio }, ctx));
		if (answer.kind !== "done") throw new Error(answer.kind === "failed" ? answer.error : t("unreachable"));
		return Uint8Array.from(atob(answer.value), (char) => char.charCodeAt(0)).buffer;
	});
	useEffect(() => {
		const made = new Player(take, () => setPlaying(undefined));
		player.current = made;
		return () => {
			made.close();
			player.current = undefined;
		};
	}, []);
	const play = useEffectEvent(async (song: string) => {
		setProblem(undefined);
		if (playing === song) {
			player.current?.stop();
			setPlaying(undefined);
			return;
		}
		setPlaying(song);
		// Before anything is fetched: a phone lets a page sound only from the press itself.
		player.current?.wake();
		const score = await action.overlap((ctx) => library.score({ song }, ctx));
		if (score.kind !== "done") {
			setPlaying(undefined);
			if (score.kind === "failed") setProblem(score.error);
			return;
		}
		await player.current
			?.play(score.value, { sound: "takes", muted: new Set(), loop: false, bars: null })
			.catch((error: unknown) => {
				setPlaying(undefined);
				setProblem(error instanceof Error ? error.message : String(error));
			});
	});
	const [opening, setOpening] = useState<string | undefined>();
	const go = async (song: string, extrapolate: boolean) => {
		setOpening(song);
		const place = await action.run((ctx) =>
			extrapolate ? library.extrapolate({ song, requestId: uuidv7() }, ctx) : library.open({ song }, ctx),
		);
		setOpening(undefined);
		if (place.kind === "done") onOpened(place.value);
	};
	const shelve = (song: string, shelved: boolean) => action.run((ctx) => library.shelve({ song, shelved }, ctx));

	const { shown, shelved } = useMemo(() => sorted(songs), [songs]);
	const row = (song: LibrarySong) => (
		<SongRow
			key={song.song}
			onExtrapolate={() => void go(song.song, true)}
			onOpen={() => void go(song.song, false)}
			onPlay={() => void play(song.song)}
			onShelve={() => void shelve(song.song, !song.shelved)}
			opening={opening === song.song}
			playing={playing === song.song}
			song={song}
		/>
	);
	return (
		<section className={styles.songs}>
			<h2 className={styles.subtitle}>{t("songs")}</h2>
			<ErrorLine text={problem ?? action.error} />
			{shown.length === 0 ? <Text className={styles.soft}>{t("noSongs")}</Text> : <ul>{shown.map(row)}</ul>}
			{shelved.length === 0 ? null : (
				<Button aria-expanded={shelfShown} hierarchy="tertiary" onClick={() => setShelfShown(!shelfShown)}>
					{shelfShown ? t("hideShelf") : t("showShelf", shelved.length)}
				</Button>
			)}
			{shelfShown && shelved.length > 0 ? <ul aria-label={t("shelfTitle")}>{shelved.map(row)}</ul> : null}
		</section>
	);
}

/** The songs off the shelf and on it, the last changed first, each version right after the song it is a version of. */
export function sorted(songs: readonly LibrarySong[]): { shown: LibrarySong[]; shelved: LibrarySong[] } {
	const shown = songs.filter((song) => !song.shelved);
	const ids = new Set(shown.map(({ song }) => song));
	const versions = Map.groupBy(
		shown.filter(({ version_of }) => version_of !== null && ids.has(version_of)),
		({ version_of }) => version_of!,
	);
	return {
		shown: shown
			.filter(({ version_of }) => version_of === null || !ids.has(version_of))
			.flatMap((song) => [song, ...(versions.get(song.song) ?? [])]),
		shelved: songs.filter((song) => song.shelved),
	};
}

const SongRow = memo(function SongRow(props: {
	readonly song: LibrarySong;
	readonly playing: boolean;
	readonly opening: boolean;
	readonly onPlay: () => void;
	readonly onOpen: () => void;
	readonly onExtrapolate: () => void;
	readonly onShelve: () => void;
}) {
	const { song, playing } = props;
	const { t } = useMessages(messages);
	const day = new Date(song.made * 1000).toLocaleDateString([], { dateStyle: "medium" });
	const words = song.words || song.heard || (song.note === song.title ? "" : song.note);
	return (
		<li className={styles.song} data-earworms-song={song.song} data-version={song.version_of !== null || undefined}>
			<Button
				aria-label={t(playing ? "stopSong" : "playSong", song.title)}
				disabled={song.voices.length === 0}
				hierarchy="secondary"
				onClick={props.onPlay}
			>
				{t(playing ? "stop" : "play")}
			</Button>
			<div className={styles.about}>
				<span className={styles.name}>{song.title}</span>
				{words === "" ? null : <span className={styles.words}>{words}</span>}
				<span className={styles.facts}>{t("facts", song.bars, song.bpm, song.voices.length, day)}</span>
			</div>
			<div className={styles.acts}>
				<Button hierarchy="secondary" onClick={props.onOpen} pending={props.opening}>
					{t("work")}
				</Button>
				<Button
					disabled={props.opening}
					hierarchy="tertiary"
					onClick={props.onExtrapolate}
					title={t("extrapolateHint")}
				>
					{t("extrapolate")}
				</Button>
				<Button hierarchy="tertiary" onClick={props.onShelve}>
					{t(song.shelved ? "unshelve" : "shelve")}
				</Button>
			</div>
		</li>
	);
});
