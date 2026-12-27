// A song in a pane: Earworms' engraving, playback (whole, or the bars picked), the shared undo and the mode the agent works in. Everything shown is
// followed state, so the agent's edit appears (and sounds, while looping) as it lands.

import { Button, IconButton, SegmentedControl, Text } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	OpenInNewIcon,
	RedoIcon,
	type ThingViewProps,
	UndoIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Mode, Score, Song, SongKind } from "./contract.ts";
import { useEdits } from "./edits.ts";
import { barOf, type Sel, total } from "./engine/edit.js";
import { EngineFrame, onThisMac, showsEngine } from "./engine-frame.tsx";
import { messages } from "./messages.ts";
import { Palette } from "./palette.tsx";
import { type Bars, Player, type Sound } from "./player.ts";
import styles from "./song.module.css";
import { type Hand, StaffEditor } from "./staff.tsx";
import { useTaps } from "./taps.ts";

export const SONG_READ = ["song", "history", "mode"] as const;

export type SongHeld = ThingViewProps<typeof SongKind, typeof SONG_READ>["held"];
type Held = SongHeld;
type Ready = Extract<Song, { kind: "ready" }>;

const SOUNDS: readonly Sound[] = ["keys", "takes", "both"];
const MODES: readonly Mode[] = ["workshop", "speedrun"];

export function SongScreen({ held }: ThingViewProps<typeof SongKind, typeof SONG_READ>) {
	const { song } = held.data;
	const { t } = useMessages(messages);
	const [page, setPage] = useState<{ url: string; song: string } | undefined>();
	// Who may edit gets Earworms' own page, which stays once shown. Who may only look gets the score, which can't be changed.
	if (page === undefined && song.kind === "ready" && held.can.write !== undefined && showsEngine()) {
		setPage({ url: song.url, song: song.song });
	}
	if (page !== undefined && held.can.write !== undefined) {
		return <EngineFrame place="session" song={page.song} url={page.url} />;
	}
	return (
		<section aria-label={t("staff")} className={styles.screen} data-earworms={song.kind}>
			{song.kind === "ready" ? (
				<Sheet held={held} song={song} />
			) : (
				<Text className={styles.notice}>{song.kind === "offline" ? t("offline", song.url) : t(song.kind)}</Text>
			)}
		</section>
	);
}

function Sheet({ held, song }: { readonly held: Held; readonly song: Ready }) {
	const { history, mode } = held.data;
	const { read, write } = held.can;
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [sound, setSound] = useState<Sound>("keys");
	const [loop, setLoop] = useState(true);
	const [muted, setMuted] = useState<ReadonlySet<number>>(new Set());
	const [playing, setPlaying] = useState(false);
	const [problem, setProblem] = useState<string | undefined>();
	const player = useRef<Player | undefined>(undefined);
	const staff = useRef<HTMLDivElement>(null);
	const { score, svg, revision, about } = song;
	const [picked, setPicked] = useState<Bars | null>(null);
	// Bars taken out of the song take the pick with them.
	const bars = picked !== null && picked.to < score.bars ? picked : null;
	const [kept, setKept] = useState(false);

	const fetchTake = useEffectEvent(async (audio: string) => {
		if (read === undefined) throw new Error(t("connecting"));
		const answer = await action.overlap((ctx) => read.take({ audio }, ctx));
		if (answer.kind !== "done") throw new Error(answer.kind === "failed" ? answer.error : t("connecting"));
		return Uint8Array.from(atob(answer.value), (char) => char.charCodeAt(0)).buffer;
	});
	useEffect(() => {
		const made = new Player(
			(audio) => fetchTake(audio),
			() => setPlaying(false),
		);
		player.current = made;
		return () => {
			made.close();
			player.current = undefined;
		};
	}, []);

	const start = (resume: boolean) => {
		setProblem(undefined);
		setPlaying(true);
		player.current?.play(score, { sound, muted, loop, bars }, resume).catch((error: unknown) => {
			player.current?.stop();
			setPlaying(false);
			setProblem(error instanceof Error ? error.message : String(error));
		});
	};
	const stop = () => {
		player.current?.stop();
		setPlaying(false);
	};
	// An edit, a mute or another sound while it plays: heard from the same place in the bar.
	const carryOn = useEffectEvent(() => {
		if (playing) start(true);
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: what a change of each has to be heard
	useEffect(() => carryOn(), [revision, sound, muted, loop, bars?.from, bars?.to]);

	useLitNotes(staff, score, playing, svg, () => player.current?.position());
	usePickedBars(staff, bars, svg);
	/** A bar pressed: that one; then another, all up to it; one already picked, none. */
	const pick = (bar: number) => {
		if (score.bars === 1 || bar < 0 || bar >= score.bars) return;
		if (bars === null) setPicked({ from: bar, to: bar });
		else if (bar >= bars.from && bar <= bars.to) setPicked(null);
		else setPicked({ from: Math.min(bars.from, bar), to: Math.max(bars.to, bar) });
	};
	/** Left and Right pick the bar before or after, Escape none. */
	const onBarKey = (key: string) => {
		if (key === "Escape") return setPicked(null);
		const bar = (bars?.from ?? -1) + (key === "ArrowRight" ? 1 : -1);
		if (bar >= 0 && bar < score.bars) setPicked({ from: bar, to: bar });
	};
	const edits = useEdits(write, score, revision);
	const [chosen, setHeldNotes] = useState<Sel | null>(null);
	// What was picked may be gone since: somebody else edits too.
	const notes = chosen !== null && chosen.p < score.parts.length && chosen.from < total(score) ? chosen : null;
	const [hand, setHand] = useState<Hand>({ length: 4, pencil: false, push: false });
	const [zoom, setZoom] = useState(1.5);
	const word = useRef<HTMLInputElement>(null);
	const ping = (pitch: number) => {
		if (!playing) player.current?.ping(pitch);
	};
	const long = score.bars > 1;
	const undoLabel = history.undo === null ? t("undo") : t("undoWhat", history.undo);
	const redoLabel = history.redo === null ? t("redo") : t("redoWhat", history.redo);

	return (
		<>
			<header className={styles.head}>
				<h1 className={styles.title}>{score.title}</h1>
				<Text className={styles.meter}>{t("meter", score.bpm, score.bars)}</Text>
			</header>
			<div className={styles.bar}>
				<Button data-earworms-play={playing} onClick={() => (playing ? stop() : start(false))}>
					{t(playing ? "stop" : "play")}
				</Button>
				<Button aria-pressed={loop} hierarchy={loop ? "secondary" : "tertiary"} onClick={() => setLoop(!loop)}>
					{t("loop")}
				</Button>
				<Choice label={t("sound")} name={(each) => t(each)} onPick={setSound} options={SOUNDS} value={sound} />
				{write === undefined ? null : (
					<>
						<IconButton
							aria-label={undoLabel}
							disabled={history.undo === null}
							hierarchy="tertiary"
							onClick={() => edits.step("undo")}
							title={undoLabel}
						>
							<UndoIcon />
						</IconButton>
						<IconButton
							aria-label={redoLabel}
							disabled={history.redo === null}
							hierarchy="tertiary"
							onClick={() => edits.step("redo")}
							title={redoLabel}
						>
							<RedoIcon />
						</IconButton>
						<Choice
							label={t("mode")}
							name={(each) => t(each)}
							onPick={(next) => action.run((ctx) => write.setMode({ mode: next }, ctx))}
							options={MODES}
							value={mode}
						/>
					</>
				)}
			</div>
			<ErrorLine text={problem ?? edits.error ?? action.error} />
			{score.parts.length === 0 ? (
				<Text className={styles.notice}>{t("empty")}</Text>
			) : (
				<>
					<div className={styles.voices}>
						{score.parts.map(({ name }, i) => (
							<Button
								aria-label={t(muted.has(i) ? "unmute" : "mute", name)}
								aria-pressed={!muted.has(i)}
								density="compact"
								hierarchy={muted.has(i) ? "tertiary" : "secondary"}
								// biome-ignore lint/suspicious/noArrayIndexKey: a voice is its place in the score
								key={i}
								onClick={() => setMuted(toggled(muted, i))}
							>
								<span className={muted.has(i) ? styles.muted : undefined}>{name}</span>
							</Button>
						))}
					</div>
					{write === undefined ? null : (
						<Palette
							edits={edits}
							hand={hand}
							onHand={setHand}
							onPicked={setHeldNotes}
							onPing={ping}
							onZoom={setZoom}
							picked={notes}
							score={score}
							word={word}
							zoom={zoom}
						/>
					)}
					<StaffEditor
						edits={write === undefined ? undefined : edits}
						hand={hand}
						onBar={pick}
						onBarKey={onBarKey}
						onHand={setHand}
						onPicked={setHeldNotes}
						onPing={ping}
						onPlay={() => (playing ? stop() : start(false))}
						onWord={() => word.current?.focus()}
						picked={notes}
						revision={revision}
						root={staff}
						score={score}
						svg={svg}
						zoom={zoom}
					/>
				</>
			)}
			{long ? (
				<div className={styles.bar}>
					<Text className={styles.meter}>
						{bars === null ? t("pickBars") : t("someBars", bars.from + 1, bars.to + 1)}
					</Text>
					{bars === null ? null : (
						<Button density="compact" hierarchy="tertiary" onClick={() => setPicked(null)}>
							{t("wholeSong")}
						</Button>
					)}
				</div>
			) : null}
			{write !== undefined && about.recording ? <Tempo song={song} write={write} /> : null}
			{write !== undefined && about.version_of !== null ? (
				<div className={styles.bar}>
					<Button
						hierarchy="secondary"
						onClick={async () => {
							const done = await action.run((ctx) => write.keep({}, ctx));
							if (done.kind === "done") setKept(true);
						}}
						pending={action.pending}
					>
						{t("keepVersion")}
					</Button>
					{kept ? <Text className={styles.meter}>{t("kept")}</Text> : null}
				</div>
			) : null}
			{sound === "takes" ? <Text className={styles.meter}>{t("oldTakes")}</Text> : null}
			{onThisMac() ? (
				<a className={styles.engine} href={`${song.url}/?song=${song.song}`} rel="noreferrer" target="_blank">
					{t("openEngine")} <OpenInNewIcon />
				</a>
			) : null}
		</>
	);
}

/** Tap along to the recording, and its notes are drafted again at that tempo: a rhythm guessed wrong is a tempo guessed wrong. */
function Tempo({ song, write }: { readonly song: Ready; readonly write: NonNullable<Held["can"]["write"]> }) {
	const { t } = useMessages(messages);
	const action = useAction(write);
	const taps = useTaps();
	const { bpm } = taps;
	return (
		<div className={styles.tempo}>
			<Text className={styles.meter}>{action.pending ? t("drafting") : t("draftHint")}</Text>
			<div className={styles.bar}>
				<Button density="compact" disabled={action.pending} hierarchy="secondary" onClick={taps.tap}>
					{taps.count === 0 ? t("tap") : t("tapping", bpm ?? 0)}
				</Button>
				{bpm === undefined || taps.count < 4 ? null : (
					<Button
						density="compact"
						onClick={async () => {
							const done = await action.run((ctx) => write.redraft({ revision: song.revision, bpm }, ctx));
							if (done.kind === "done") taps.clear();
						}}
						pending={action.pending}
					>
						{t("useTempo", bpm)}
					</Button>
				)}
			</div>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** One of a few, side by side. */
function Choice<T extends string>(props: {
	readonly label: string;
	readonly options: readonly T[];
	readonly value: T;
	readonly name: (option: T) => string;
	readonly onPick: (option: T) => void;
}) {
	return (
		<SegmentedControl.Root<T>
			aria-label={props.label}
			density="compact"
			onValueChange={([next]) => {
				if (next !== undefined) props.onPick(next);
			}}
			value={[props.value]}
		>
			{props.options.map((option) => (
				<SegmentedControl.Item key={option} value={option}>
					{props.name(option)}
				</SegmentedControl.Item>
			))}
		</SegmentedControl.Root>
	);
}

function toggled(set: ReadonlySet<number>, item: number): ReadonlySet<number> {
	const next = new Set(set);
	if (!next.delete(item)) next.add(item);
	return next;
}

/** Marks the picked bars (`data-picked`) on the engraving. */
function usePickedBars(staff: React.RefObject<HTMLDivElement | null>, bars: Bars | null, svg: string): void {
	const from = bars?.from ?? -1;
	const to = bars?.to ?? -1;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new engraving has new bars to mark
	useEffect(() => {
		for (const each of staff.current?.querySelectorAll<SVGElement>("[data-bar]") ?? []) {
			const bar = Number(each.dataset.bar);
			each.toggleAttribute("data-picked", bar >= from && bar <= to);
		}
	}, [from, to, svg]);
}

/** Marks the notes sounding now (`data-lit`) on the engraving, which React sets whole and never reads back. */
function useLitNotes(
	staff: React.RefObject<HTMLDivElement | null>,
	score: Score,
	playing: boolean,
	svg: string,
	position: () => number | undefined,
): void {
	const now = useEffectEvent(position);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new engraving has new notes to mark
	useEffect(() => {
		if (!playing || staff.current === null) return;
		const notes = [...staff.current.querySelectorAll<SVGElement>(".note[data-start]")].map((note) => {
			const start = Number(note.dataset.start);
			return { note, start, end: start + Number(note.dataset.length) };
		});
		let frame = 0;
		let shown = -1;
		let was = -1;
		const draw = () => {
			frame = requestAnimationFrame(draw);
			const place = now();
			// As fine as a 64th.
			const tick = place === undefined ? -1 : Math.floor(place * 4) / 4;
			if (tick === shown) return;
			// The line it is on stays in sight.
			const bar = tick < 0 ? -1 : barOf(score, tick);
			if (bar !== was)
				staff.current
					?.querySelector(`[data-bar="${bar}"]`)
					?.scrollIntoView({ block: "nearest", inline: "nearest" });
			was = bar;
			shown = tick;
			for (const { note, start, end } of notes)
				note.toggleAttribute("data-lit", tick >= start - 1e-6 && tick < end - 1e-6);
		};
		draw();
		return () => {
			cancelAnimationFrame(frame);
			for (const { note } of notes) note.removeAttribute("data-lit");
		};
	}, [playing, svg]);
}
