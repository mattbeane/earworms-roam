// The staff as an editor: press a note or a rest to pick it, drag a note up or down for pitch and sideways for time, drag the
// handle at the end of what is picked for its length. With the pencil, a press writes a note where it lands. The keys are
// those of notation programs. For a reader without the edit tick it is the engraving, with bars to pick.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Score } from "./contract.ts";
import type { Edits } from "./edits.ts";
import * as E from "./engine/edit.js";
import { closest, type Grid, geometry, slots } from "./engine/placement.js";
import { messages } from "./messages.ts";
import { pitchName } from "./music.ts";
import styles from "./song.module.css";

/** What the hand holds: the length it writes next, whether it writes, and whether a length pushes what follows. */
export type Hand = { readonly length: number; readonly pencil: boolean; readonly push: boolean };

/** The number keys of notation programs, in sixteenths. */
export const KEYS: Readonly<Record<string, number>> = { 3: 1, 4: 2, 5: 4, 6: 8, 7: 16 };

/** How far a pointer moves before a press is a drag, and per semitone while it is one, in pixels. */
const DRAG_PX = 5;
const SEMITONE_PX = 8;

type Drag = {
	readonly id: number;
	readonly x: number;
	readonly y: number;
	readonly picked: E.Sel;
	/** What is dragged: a picked note, or the handle at its end. */
	readonly by: "note" | "end";
	/** From the pointer to the middle of what it took hold of. */
	readonly grip: number;
	axis?: "pitch" | "time" | "length";
	semitones: number;
	tick: number;
};
type Hint = { readonly x: number; readonly y: number; readonly text: string; readonly line?: number };

export function StaffEditor(props: {
	readonly score: Score;
	readonly svg: string;
	readonly revision: string;
	readonly root: React.RefObject<HTMLDivElement | null>;
	readonly edits: Edits | undefined;
	readonly picked: E.Sel | null;
	readonly onPicked: (picked: E.Sel | null) => void;
	readonly hand: Hand;
	readonly onHand: (hand: Hand) => void;
	readonly zoom: number;
	readonly onBar: (bar: number) => void;
	/** Escape and the arrows where no note is picked. */
	readonly onBarKey: (key: string) => void;
	readonly onPlay: () => void;
	readonly onPing: (pitch: number) => void;
	readonly onWord: () => void;
}) {
	const { score, svg, revision, root, edits, picked, onPicked, hand, onHand, zoom } = props;
	const { t } = useMessages(messages);
	const drag = useRef<Drag | null>(null);
	/** The press now ending was the editor's: its click picks no bar. */
	const taken = useRef(false);
	const clipping = useRef<E.Clipping | null>(null);
	const [hint, setHint] = useState<Hint | null>(null);
	const [handle, setHandle] = useState<{ x: number; y: number; from: number } | null>(null);
	const long = score.bars > 1;
	const width = Number(/viewBox="0 0 (\d+)/.exec(svg)?.[1] ?? 0);

	usePicked(root, picked, svg);
	// What the keys pick comes into sight. What a pointer picks is, and stays under it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only another pick moves the page
	useEffect(() => {
		if (picked === null || root.current === null || taken.current) return;
		const [sign] = signsIn(root.current, picked.p, picked.from, picked.to);
		sign?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [picked?.p, picked?.from]);

	// The handle at the end of the one note or rest that is picked, and the line it draws from where that starts.
	const one = picked !== null && picked.bars !== true && (picked.last ?? picked.p) === picked.p;
	const single = one && E.notesIn(score, picked).length < 2 ? picked : null;
	const [part, from, to] = [single?.p ?? -1, single?.from ?? 0, single?.to ?? 0];
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new engraving or zoom puts it elsewhere
	useLayoutEffect(() => {
		const staff = root.current;
		if (staff === null || edits === undefined || part < 0) return setHandle(null);
		const place = () => {
			const ends = gridOf(staff, score, part, to - 1e-4);
			const starts = gridOf(staff, score, part, from);
			if (ends === undefined || starts === undefined) return setHandle(null);
			const box = staff.parentElement!.getBoundingClientRect();
			const x = ends.x(to);
			// On another line than its start, the line runs from the bar's left.
			const left = starts.top === ends.top ? starts.x(from) : ends.x(ends.from);
			setHandle({ x: x - box.left, y: ends.top - 2 * ends.gap - box.top, from: Math.min(left, x) - box.left });
		};
		place();
		const watch = new ResizeObserver(place);
		watch.observe(staff);
		return () => watch.disconnect();
	}, [svg, part, from, to, zoom, edits === undefined]);

	const make = (label: string, command: Parameters<Edits["make"]>[1], done: (next: E.Sel) => void = onPicked) =>
		edits?.make(label, command, done);
	const pingFirst = (at: E.Sel) => {
		const [note] = E.notesIn(edits?.latest() ?? score, at);
		if (note !== undefined) props.onPing(note.pitch);
	};
	const letGo = () => {
		if (drag.current !== null && root.current !== null) lift(root.current, drag.current.picked, 0, score);
		drag.current = null;
		setHint(null);
	};
	/** A key's or the pencil's place for a new note: the pointer's, on a grid as fine as the note is short. */
	const penAt = (point: Point) => {
		const found = root.current === null ? undefined : staffNear(root.current, point);
		if (found === undefined) return;
		const { p, bar } = found;
		const grid = geometry(found.staff, E.keyAt(score, bar).fifths);
		if (point.y < grid.top - 5 * grid.gap || point.y > grid.base + 5 * grid.gap) return;
		const start = closest(slots(grid, hand.length % 2 === 0 ? 2 : 1, tupletsOf(score, p)), grid.x, point.x);
		return { p, grid, start, pitch: grid.pitchAt(point.y) };
	};
	const hintAt = (grid: Grid, time: number, text: string, pitch?: number): Hint => ({
		x: grid.x(time),
		y: grid.top - 2 * grid.gap,
		text,
		line: (pitch === undefined ? grid.base : grid.yAt(pitch)) - grid.top + 2 * grid.gap,
	});
	/** The place nearest a point on voice `p`'s staves: where something starts, or `ends`. */
	const timeAt = (staff: Element, point: Point, p: number, ends = false) => {
		const found = staffNear(staff, point, p);
		if (found === undefined) return undefined;
		const grid = geometry(found.staff, E.keyAt(score, found.bar).fifths);
		const times = slots(grid, 1, tupletsOf(score, p));
		return { grid, time: closest(ends ? [...times.slice(1), grid.to] : times, grid.x, point.x) };
	};

	const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
		taken.current = false;
		const staff = root.current;
		if (edits === undefined || staff === null || event.button !== 0 || !event.isPrimary) return;
		const point = { x: event.clientX, y: event.clientY };
		const latest = edits.latest();
		const hold = (what: E.Sel, by: Drag["by"], grip: number) => {
			event.currentTarget.setPointerCapture(event.pointerId);
			drag.current = { id: event.pointerId, ...point, picked: what, by, grip, semitones: 0, tick: -1 };
		};
		if ((event.target as Element).closest("[data-earworms-handle]") !== null && single !== null) {
			taken.current = true;
			const ends = gridOf(staff, score, single.p, single.to - 1e-4);
			hold(single, "end", ends === undefined ? 0 : point.x - ends.x(single.to));
			return;
		}
		const sign = signAt(staff, point, event.pointerType === "touch" ? 16 : 7);
		if (hand.pencil && (sign === undefined || sign.index < 0)) {
			const pen = penAt(point);
			if (pen === undefined) return;
			taken.current = true;
			props.onPing(pen.pitch);
			const at = { p: pen.p, from: pen.start, to: E.q(pen.start + hand.length) };
			make(t("wrote", pitchName(pen.pitch)), (now) => write(now, at, pen.pitch, hand.length));
			setHint(null);
			return;
		}
		if (sign === undefined) return;
		taken.current = true;
		const note = sign.index < 0 ? undefined : latest.parts[sign.p]?.notes[sign.index];
		const pressed =
			note === undefined ? { p: sign.p, from: sign.start, to: E.q(sign.start + sign.length) } : E.pick(sign.p, note);
		if (event.shiftKey && picked !== null) return onPicked(E.joined(picked, pressed));
		// A press on one of several picked notes takes hold of them all.
		const inside =
			picked !== null && picked.p === pressed.p && pressed.from >= picked.from && pressed.to <= picked.to;
		const what = inside && E.notesIn(latest, picked).length > 1 ? picked : pressed;
		onPicked(what);
		if (note === undefined) return;
		props.onPing(note.pitch);
		const lead = E.notesIn(latest, what)[0]!;
		const starts = gridOf(staff, latest, what.p, lead.start);
		hold(what, "note", starts === undefined ? 0 : point.x - starts.x(lead.start));
	};

	const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
		const staff = root.current;
		const held = drag.current;
		const point = { x: event.clientX, y: event.clientY };
		if (staff === null) return;
		if (held === null) {
			if (!hand.pencil || edits === undefined || event.pointerType === "touch") return;
			const pen = penAt(point);
			setHint(
				pen === undefined
					? null
					: hintAt(pen.grid, pen.start, `${pitchName(pen.pitch)} · ${E.placeName(score, pen.start)}`, pen.pitch),
			);
			return;
		}
		if (held.id !== event.pointerId) return;
		const [across, up] = [point.x - held.x, held.y - point.y];
		if (held.axis === undefined && Math.hypot(across, up) < DRAG_PX) return;
		// The first clear movement chooses, so that a change of pitch never moves a note in time.
		held.axis ??= held.by === "end" ? "length" : Math.abs(across) > Math.abs(up) ? "time" : "pitch";
		const { p, from } = held.picked;
		if (held.axis === "pitch") {
			const semitones = Math.round(up / SEMITONE_PX);
			const [lead] = E.notesIn(score, held.picked);
			if (lead === undefined || lead.pitch + semitones < 24 || lead.pitch + semitones > 96) return;
			if (semitones !== held.semitones) props.onPing(lead.pitch + semitones);
			held.semitones = semitones;
			lift(staff, held.picked, semitones, score);
			const on = gridOf(staff, score, p, lead.start);
			if (on === undefined) return;
			const pitch = lead.pitch + semitones;
			const text = `${pitchName(pitch)}${semitones === 0 ? "" : ` (${semitones > 0 ? "+" : "−"}${Math.abs(semitones)})`}`;
			setHint({ x: on.x(lead.start), y: Math.min(on.top, on.yAt(pitch)) - 2 * on.gap, text });
			return;
		}
		const over = timeAt(staff, { x: point.x - held.grip, y: point.y }, p, held.axis === "length");
		if (over === undefined) return;
		if (held.axis === "length") {
			held.tick = Math.max(E.q(from + 0.5), over.time);
			const length = E.writtenLength(score, held.picked, E.q(held.tick - from));
			setHint(hintAt(over.grid, Math.max(held.tick, over.grid.from), E.lengthName(length)));
			return;
		}
		held.tick = over.time;
		const first = score.parts[p]!.notes[0]?.start === E.notesIn(score, held.picked)[0]?.start;
		const place = E.placeName(score, held.tick);
		setHint(hintAt(over.grid, held.tick, first ? t("wholeVoice", place) : place));
	};

	const onPointerUp = (event: React.PointerEvent<HTMLElement>) => {
		const held = drag.current;
		if (held === null || held.id !== event.pointerId) return;
		letGo();
		const { picked: what, axis, semitones, tick } = held;
		if (axis === "pitch") make(t("tuned"), (now) => E.transposed(now, what, semitones));
		if (axis === "time" && tick >= 0) make(t("shifted"), (now) => E.movedTo(now, what, tick));
		if (axis === "length" && tick >= 0) {
			make(t("resized"), (now) =>
				E.lasting(now, what, E.writtenLength(now, what, E.q(tick - what.from)), hand.push),
			);
		}
	};

	/** What a key does to the music; whether it did anything. */
	const onNoteKey = (event: React.KeyboardEvent): boolean => {
		if (edits === undefined) return false;
		const { key, shiftKey, altKey } = event;
		const command = event.metaKey || event.ctrlKey;
		const now = edits.latest();
		if (command && key.toLowerCase() === "z") {
			edits.step(shiftKey ? "redo" : "undo");
			return true;
		}
		if (!command && !altKey && key.toLowerCase() === "n") {
			onHand({ ...hand, pencil: !hand.pencil });
			return true;
		}
		if (key === "Escape") {
			if (drag.current !== null) letGo();
			else if (hand.pencil) onHand({ ...hand, pencil: false });
			else if (picked !== null) onPicked(null);
			else return false;
			setHint(null);
			return true;
		}
		const length = command || altKey ? undefined : KEYS[key];
		if (length !== undefined) onHand({ ...hand, length });
		// With the pencil a length is the next note's.
		if (length !== undefined && hand.pencil) return true;
		if (picked === null) {
			if (command && key.toLowerCase() === "a" && now.parts.length > 0) onPicked(E.pickAll(now));
			else return length !== undefined;
			return true;
		}
		const [note] = E.notesIn(now, picked);
		if (command) {
			switch (key.toLowerCase()) {
				case "a":
					onPicked(E.pickAll(now));
					return true;
				case "x":
				case "c":
					if (note === undefined) return false;
					clipping.current = E.copied(now, picked);
					if (key.toLowerCase() === "x") make(t("erased"), (score) => E.erased(score, picked));
					return true;
				case "v":
					make(t("pasted"), (score) => E.pasted(score, picked, clipping.current));
					return true;
				case "l":
					props.onWord();
					return true;
			}
		}
		if (key === "ArrowUp" || key === "ArrowDown") {
			const by = (key === "ArrowUp" ? 1 : -1) * (shiftKey || command ? 12 : 1);
			make(
				t("tuned"),
				(score) => E.transposed(score, picked, by),
				(next) => {
					onPicked(next);
					pingFirst(next);
				},
			);
			return true;
		}
		if (key === "ArrowLeft" || key === "ArrowRight") {
			const by = key === "ArrowRight" ? 1 : -1;
			if (altKey) {
				if (note !== undefined) make(t("shifted"), (score) => E.movedTo(score, picked, E.q(note.start + by)));
			} else {
				const next = shiftKey ? E.stretch(now, picked, by) : E.step(now, picked, by);
				onPicked(next);
				if (!shiftKey) pingFirst(next);
			}
			return true;
		}
		if (command || altKey) return false;
		const change = (size: (was: number) => number | null) => {
			make(t("resized"), (score) => {
				const [first, more] = E.notesIn(score, picked);
				const was = first !== undefined && more === undefined ? first.length : E.q(picked.to - picked.from);
				const next = size(E.writtenLength(score, picked, was));
				return next === null || next <= 0 ? null : E.lasting(score, picked, next, hand.push);
			});
			return true;
		};
		if (length !== undefined) return change(() => length);
		if (key === ".") return change(E.dotted);
		if (key === "]" || key === "[") return change((was) => was + (key === "]" ? 1 : -1));
		if (key === "Backspace" || key === "Delete" || key === "0") {
			make(t("erased"), (score) => E.erased(score, picked));
			return true;
		}
		const pitch = key.length === 1 ? E.lettered(now, picked, key) : null;
		if (pitch === null) return false;
		props.onPing(pitch);
		// On a note the letter is its new pitch; on a rest it is a new note, and the next letter goes after it.
		if (note !== undefined)
			make(t("tuned"), (score) => E.transposed(score, E.pick(picked.p, note), pitch - note.pitch));
		else {
			const at = { p: picked.p, from: picked.from, to: E.q(picked.from + hand.length) };
			make(
				t("wrote", pitchName(pitch)),
				(score) => write(score, at, pitch, hand.length),
				({ p, to }) => onPicked({ p, from: to, to: E.q(to + hand.length) }),
			);
		}
		return true;
	};

	const engraving = useMarkup(svg);
	return (
		<div className={styles.scroll}>
			<div
				aria-label={t(edits === undefined ? "pickBars" : "editor")}
				className={styles.sheet}
				data-dragging={(hint !== null && !hand.pencil) || undefined}
				data-editing={edits !== undefined || undefined}
				data-pencil={(edits !== undefined && hand.pencil) || undefined}
				data-long={long || undefined}
				onClick={(event) => {
					if (taken.current) return;
					if (picked !== null) return onPicked(null);
					const bar = (event.target as Element).closest<SVGElement>("[data-bar]")?.dataset.bar;
					if (bar !== undefined) props.onBar(Number(bar));
				}}
				onKeyDown={(event) => {
					taken.current = false;
					if (event.key === " ") props.onPlay();
					else if (!onNoteKey(event)) {
						if (!["Escape", "ArrowLeft", "ArrowRight"].includes(event.key) || event.altKey || event.metaKey)
							return;
						props.onBarKey(event.key);
					}
					event.preventDefault();
				}}
				onLostPointerCapture={letGo}
				onPointerCancel={letGo}
				onPointerDown={onPointerDown}
				onPointerLeave={() => drag.current === null && setHint(null)}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				role="application"
				style={
					long
						? { minInlineSize: `${34 * zoom}rem`, maxInlineSize: `${72 * zoom}rem` }
						: { inlineSize: `${Math.round(width * 0.55 * zoom)}px` }
				}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: an application takes the keys itself
				tabIndex={0}
			>
				<div
					className={styles.staff}
					// biome-ignore lint/security/noDangerouslySetInnerHtml: the local engine's engraving, which escapes the words it sets
					dangerouslySetInnerHTML={engraving}
					data-earworms-staff={revision}
					data-long={long || undefined}
					ref={root}
				/>
				{handle === null ? null : (
					<>
						<div
							className={styles.held}
							style={{
								insetInlineStart: handle.from,
								inlineSize: handle.x - handle.from,
								insetBlockStart: handle.y,
							}}
						/>
						<div
							className={styles.handle}
							data-earworms-handle=""
							style={{ insetInlineStart: handle.x, insetBlockStart: handle.y }}
							title={t("handle")}
						/>
					</>
				)}
			</div>
			{hint === null ? null : (
				<div className={styles.spot} data-earworms-spot="" style={{ left: hint.x, top: hint.y }}>
					{hint.text}
					{hint.line === undefined ? null : <span style={{ blockSize: hint.line }} />}
				</div>
			)}
		</div>
	);
}

/** One object for one engraving: React sets it once and leaves what is marked on it alone. */
function useMarkup(svg: string): { __html: string } {
	const [kept, setKept] = useState({ __html: svg });
	if (kept.__html === svg) return kept;
	const next = { __html: svg };
	setKept(next);
	return next;
}

/** Marks what is picked (`data-held`) on the engraving. */
function usePicked(root: React.RefObject<HTMLDivElement | null>, picked: E.Sel | null, svg: string): void {
	const { p, from, to } = picked ?? { p: -1, from: 0, to: 0 };
	const last = picked?.last ?? p;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new engraving has new signs to mark
	useEffect(() => {
		if (root.current === null || p < 0) return;
		const { current } = root;
		const signs = Array.from({ length: last - p + 1 }, (_, i) => signsIn(current, p + i, from, to)).flat();
		for (const sign of signs) sign.setAttribute("data-held", "");
		return () => {
			for (const sign of signs) sign.removeAttribute("data-held");
		};
	}, [p, last, from, to, svg]);
}

/** Shows the picked notes `semitones` higher while they are dragged, each on the line or space it would be on. */
function lift(root: HTMLElement, picked: E.Sel, semitones: number, score: Score): void {
	for (const sign of signsIn(root, picked.p, picked.from, picked.to) as SVGGraphicsElement[]) {
		const note = score.parts[picked.p]?.notes[Number(sign.dataset.index)];
		const grid = gridOf(root, score, picked.p, Number(sign.dataset.start));
		if (note === undefined || grid === undefined) continue;
		const up = grid.yAt(note.pitch) - grid.yAt(note.pitch + semitones);
		// The drawing's own units: a page's pixels over how much the drawing is scaled.
		sign.style.translate = semitones === 0 ? "" : `0 ${-up / (sign.getScreenCTM()?.d || 1)}px`;
	}
}

const write = (score: Score, at: E.Sel, pitch: number, length: number) =>
	E.written(score, at, [{ pitch, start: 0, length, word: "" }]);

const tupletsOf = (score: Score, p: number) =>
	(score.parts[p] as { tuplets?: { start: number; length: number; n: number }[] } | undefined)?.tuplets ?? [];

type Point = { readonly x: number; readonly y: number };

/** The staff of voice `p` (any voice's when left out) nearest a point. */
function staffNear(root: Element, { x, y }: Point, p?: number) {
	let best: { staff: SVGElement; away: number } | undefined;
	for (const staff of root.querySelectorAll<SVGElement>(`.staff${p === undefined ? "" : `[data-part="${p}"]`}`)) {
		const { left, right, top, bottom } = staff.querySelectorAll(":scope > path")[2]!.getBoundingClientRect();
		const away = Math.abs((top + bottom) / 2 - y) + 4 * Math.max(0, left - x, x - right);
		if (best === undefined || away < best.away) best = { staff, away };
	}
	if (best === undefined) return undefined;
	return { staff: best.staff, p: Number(best.staff.dataset.part), bar: Number(best.staff.dataset.bar) };
}

/** Where the times of the bar at `time` are drawn in voice `p`. */
function gridOf(root: Element, score: Score, p: number, time: number): Grid | undefined {
	const bar = E.barOf(score, time);
	const staff = root.querySelector(`.staff[data-part="${p}"][data-bar="${bar}"]`);
	return staff === null ? undefined : geometry(staff, E.keyAt(score, bar).fifths);
}

/** The sign under a point, or within `reach` pixels of it: a note's (`index`, its place in the voice) or a rest's (-1). */
function signAt(root: Element, { x, y }: Point, reach: number) {
	let best: { sign: SVGElement; away: number } | undefined;
	for (const sign of root.querySelectorAll<SVGElement>(".note[data-start], .rest[data-start]")) {
		const { left, right, top, bottom } = (sign.querySelector(".notehead") ?? sign).getBoundingClientRect();
		const away = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
		if (away <= reach && (best === undefined || away < best.away)) best = { sign, away };
	}
	if (best === undefined) return undefined;
	const { part, index, start, length } = best.sign.dataset;
	return { p: Number(part), index: Number(index), start: Number(start), length: Number(length) };
}

/** The signs of what a voice does from `from` to `to`: a note held over a barline or a beat has several. */
function signsIn(root: Element, p: number, from: number, to: number): SVGElement[] {
	return [...root.querySelectorAll<SVGElement>(`.note[data-part="${p}"], .rest[data-part="${p}"]`)].filter(
		({ dataset }) => Number(dataset.start) >= from - 1e-6 && Number(dataset.start) < to - 1e-6,
	);
}
