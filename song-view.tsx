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
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { BAR, type Mode, type Song, type SongKind } from "./contract.ts";
import { useFirstNoteDrag } from "./drag.ts";
import { messages } from "./messages.ts";
import { placeName } from "./music.ts";
import { type Bars, Player, type Sound } from "./player.ts";
import styles from "./song.module.css";
import { useTaps } from "./taps.ts";

export const SONG_READ = ["song", "history", "mode"] as const;

type Held = ThingViewProps<typeof SongKind, typeof SONG_READ>["held"];
type Ready = Extract<Song, { kind: "ready" }>;

const SOUNDS: readonly Sound[] = ["keys", "takes", "both"];
const MODES: readonly Mode[] = ["workshop", "speedrun"];

export function SongScreen({ held }: ThingViewProps<typeof SongKind, typeof SONG_READ>) {
	const { song } = held.data;
	const { t } = useMessages(messages);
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

	useLitNotes(staff, playing, svg, () => player.current?.position());
	usePickedBars(staff, bars, svg);
	/** A bar pressed: that one; then another, all up to it; one already picked, none. */
	const pick = (bar: number) => {
		if (score.bars === 1 || bar < 0 || bar >= score.bars) return;
		if (bars === null) setPicked({ from: bar, to: bar });
		else if (bar >= bars.from && bar <= bars.to) setPicked(null);
		else setPicked({ from: Math.min(bars.from, bar), to: Math.max(bars.to, bar) });
	};
	const drag = useFirstNoteDrag(
		write === undefined
			? undefined
			: (part, to) => {
					const op = "move_voice" as const;
					const at = { bar: Math.floor(to / BAR) + 1, at: to % BAR };
					const label = t("moved", score.parts[part]!.name, placeName(to)).slice(0, 80);
					void action.run((ctx) => write.edit({ revision, label, ops: [{ op, voice: part + 1, to: at }] }, ctx));
				},
	);
	const { spot } = drag;
	/** Left and Right pick the bar before or after. */
	const onKey = ({ key }: React.KeyboardEvent) => {
		if (key === "Escape" && !drag.cancel()) setPicked(null);
		if (key !== "ArrowLeft" && key !== "ArrowRight") return;
		const bar = (bars?.from ?? -1) + (key === "ArrowRight" ? 1 : -1);
		if (bar >= 0 && bar < score.bars) setPicked({ from: bar, to: bar });
	};
	// The engraving comes from the engine on this machine, which escapes the words it sets.
	const engraving = useMemo(() => ({ __html: svg }), [svg]);
	const width = Number(/viewBox="0 0 (\d+)/.exec(svg)?.[1] ?? 0);
	// One bar is drawn at its size. A longer song is a page of lines, as wide as there is room.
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
							onClick={() => action.run((ctx) => write.undo({}, ctx))}
							title={undoLabel}
						>
							<UndoIcon />
						</IconButton>
						<IconButton
							aria-label={redoLabel}
							disabled={history.redo === null}
							hierarchy="tertiary"
							onClick={() => action.run((ctx) => write.redo({}, ctx))}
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
			<ErrorLine text={problem ?? action.error} />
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
					<div className={styles.scroll}>
						<div
							className={styles.staff}
							// biome-ignore lint/security/noDangerouslySetInnerHtml: the local engine's engraving (above)
							dangerouslySetInnerHTML={engraving}
							data-earworms-staff={revision}
							ref={staff}
							data-long={long || undefined}
							aria-label={t("pickBars")}
							data-movable={write !== undefined || undefined}
							data-dragging={spot !== null || undefined}
							{...drag.handlers}
							onClick={(event) => {
								if (drag.wasDrag()) return;
								const bar = (event.target as Element).closest<SVGElement>("[data-bar]")?.dataset.bar;
								if (bar !== undefined) pick(Number(bar));
							}}
							onKeyDown={onKey}
							role="application"
							tabIndex={long ? 0 : -1}
							style={long ? undefined : { inlineSize: `${Math.round(width * 0.55)}px` }}
						/>
					</div>
					{spot === null ? null : (
						<div className={styles.spot} data-earworms-spot={spot.start} style={{ left: spot.x, top: spot.y }}>
							{t("startsAt", Math.floor(spot.start / BAR) + 1, beatName(spot.start % BAR))}
						</div>
					)}
					{write === undefined ? null : <Text className={styles.meter}>{t("dragFirst")}</Text>}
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

/** Where in a bar, as it is counted aloud: 6 is `2 &`. */
function beatName(at: number): string {
	return `${Math.floor(at / 4) + 1}${["", " e", " &", " a"][at % 4]}`;
}

/** Whether this page can reach Earworms' own page, which answers on the engine's machine alone (not to a phone). */
function onThisMac(): boolean {
	return /^(localhost|127\.0\.0\.1|.+\.localhost)$/.test(location.hostname);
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
		const draw = () => {
			frame = requestAnimationFrame(draw);
			const place = now();
			const tick = place === undefined ? -1 : Math.floor(place);
			if (tick === shown) return;
			// The line it is on stays in sight.
			if (tick >= 0 && Math.floor(tick / BAR) !== Math.floor(shown / BAR)) {
				staff.current
					?.querySelector(`[data-bar="${Math.floor(tick / BAR)}"]`)
					?.scrollIntoView({ block: "nearest", inline: "nearest" });
			}
			shown = tick;
			for (const { note, start, end } of notes) note.toggleAttribute("data-lit", tick >= start && tick < end);
		};
		draw();
		return () => {
			cancelAnimationFrame(frame);
			for (const { note } of notes) note.removeAttribute("data-lit");
		};
	}, [playing, svg]);
}
