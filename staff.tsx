// The staff as an editor: press a note or a rest to pick it, drag a note up or down for pitch and sideways for time, drag the
// handle at the end of what is picked for its length. With the pencil, a press writes a note where it lands. The keys are
// those of notation programs. For a reader without the edit tick it is the engraving, with bars to pick.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BAR, type Note, type Score } from "./contract.ts";
import type { Edits } from "./edits.ts";
import { heightOf, pitchAt, type Sign, type Staff, signAt, signsIn, staffNear, staffOf, tickAt } from "./engraving.ts";
import { messages } from "./messages.ts";
import { lengthName, pitchName } from "./music.ts";
import {
	type Clipping,
	copied,
	dotted,
	erased,
	lasting,
	lettered,
	movedTo,
	notesIn,
	type Picked,
	pasted,
	pickAll,
	pickNote,
	step,
	stretch,
	transposed,
	written,
} from "./selection.ts";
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
	readonly picked: Picked;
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
	readonly picked: Picked | null;
	readonly onPicked: (picked: Picked | null) => void;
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
	const clipping = useRef<Clipping>([]);
	const [hint, setHint] = useState<Hint | null>(null);
	const [handle, setHandle] = useState<{ x: number; y: number; from: number } | null>(null);
	const long = score.bars > 1;
	const width = Number(/viewBox="0 0 (\d+)/.exec(svg)?.[1] ?? 0);

	usePicked(root, picked, svg);
	// What the keys pick comes into sight. What a pointer picks is, and stays under it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: only another pick moves the page
	useEffect(() => {
		if (picked === null || root.current === null || taken.current) return;
		const [sign] = signsIn(root.current, picked.part, picked.from, picked.to);
		sign?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [picked?.part, picked?.from]);

	// The handle at the end of the one note or rest that is picked, and the line it draws from where that starts.
	const single = picked !== null && notesIn(score, picked).length < 2 ? picked : null;
	const [part, from, to] = [single?.part ?? -1, single?.from ?? 0, single?.to ?? 0];
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new engraving or zoom puts it elsewhere
	useLayoutEffect(() => {
		const staff = root.current;
		if (staff === null || edits === undefined || part < 0) return setHandle(null);
		const place = () => {
			const ends = staffOf(staff, part, to, true);
			const starts = staffOf(staff, part, from);
			if (ends === undefined || starts === undefined) return setHandle(null);
			const box = staff.parentElement!.getBoundingClientRect();
			const x = ends.ticks[to - ends.from]!;
			// On another line than its start, the line runs from the bar's left.
			const left = starts.top === ends.top ? starts.ticks[from - starts.from]! : ends.ticks[0]!;
			setHandle({ x: x - box.left, y: ends.top - 2 * ends.gap - box.top, from: Math.min(left, x) - box.left });
		};
		place();
		const watch = new ResizeObserver(place);
		watch.observe(staff);
		return () => watch.disconnect();
	}, [svg, part, from, to, zoom, edits === undefined]);

	const make = (command: Parameters<Edits["make"]>[0], done: (next: Picked) => void = onPicked) =>
		edits?.make(command, done);
	const pingFirst = (at: Picked) => {
		const [note] = notesIn(edits?.latest() ?? score, at);
		if (note !== undefined) props.onPing(note.pitch);
	};
	const letGo = () => {
		if (drag.current !== null && root.current !== null) lift(root.current, drag.current.picked, 0, score);
		drag.current = null;
		setHint(null);
	};
	/** A key's or the pencil's place for a new note: the pointer's, on a grid as fine as the note is short. */
	const penAt = (point: { x: number; y: number }) => {
		const staff = root.current === null ? undefined : staffNear(root.current, point);
		if (staff === undefined || point.y < staff.top - 5 * staff.gap || point.y > staff.bottom + 5 * staff.gap) return;
		const start = tickAt(staff, point.x, false, hand.length % 2 === 0 ? 2 : 1);
		return { staff, start, pitch: Math.min(96, Math.max(24, pitchAt(staff, point.y))) };
	};
	const hintAt = (staff: Staff, tick: number, text: string, pitch?: number): Hint => ({
		x: staff.ticks[tick - staff.from]!,
		y: staff.top - 2 * staff.gap,
		text,
		line: (pitch === undefined ? staff.bottom : heightOf(staff, pitch)) - staff.top + 2 * staff.gap,
	});

	const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
		taken.current = false;
		const staff = root.current;
		if (edits === undefined || staff === null || event.button !== 0 || !event.isPrimary) return;
		const point = { x: event.clientX, y: event.clientY };
		const latest = edits.latest();
		const hold = (what: Picked, by: Drag["by"], grip: number) => {
			event.currentTarget.setPointerCapture(event.pointerId);
			drag.current = { id: event.pointerId, ...point, picked: what, by, grip, semitones: 0, tick: -1 };
		};
		if ((event.target as Element).closest("[data-earworms-handle]") !== null && single !== null) {
			taken.current = true;
			const ends = staffOf(staff, single.part, single.to, true);
			hold(single, "end", ends === undefined ? 0 : point.x - ends.ticks[single.to - ends.from]!);
			return;
		}
		const sign = signAt(staff, point, event.pointerType === "touch" ? 16 : 7);
		if (hand.pencil && (sign === undefined || sign.index < 0)) {
			const pen = penAt(point);
			if (pen === undefined) return;
			taken.current = true;
			props.onPing(pen.pitch);
			const at = { part: pen.staff.part, from: pen.start, to: pen.start + hand.length };
			make(
				() => written(at, pen.pitch, hand.length),
				() => onPicked(at),
			);
			setHint(null);
			return;
		}
		if (sign === undefined) return;
		taken.current = true;
		const note = noteOf(latest, sign);
		const pressed = note === undefined ? restOf(sign) : pickNote(sign.part, note);
		if (event.shiftKey && picked !== null && picked.part === sign.part) {
			onPicked({ part: sign.part, from: Math.min(picked.from, pressed.from), to: Math.max(picked.to, pressed.to) });
			return;
		}
		// A press on one of several picked notes takes hold of them all.
		const inside =
			picked !== null && picked.part === pressed.part && pressed.from >= picked.from && pressed.to <= picked.to;
		const what = inside && notesIn(latest, picked).length > 1 ? picked : pressed;
		onPicked(what);
		if (note === undefined) return;
		props.onPing(note.pitch);
		const lead = notesIn(latest, what)[0]!;
		const starts = staffOf(staff, what.part, lead.start);
		hold(what, "note", starts === undefined ? 0 : point.x - starts.ticks[lead.start - starts.from]!);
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
					: hintAt(pen.staff, pen.start, `${pitchName(pen.pitch)} · ${beatName(pen.start)}`, pen.pitch),
			);
			return;
		}
		if (held.id !== event.pointerId) return;
		const [across, up] = [point.x - held.x, held.y - point.y];
		if (held.axis === undefined && Math.hypot(across, up) < DRAG_PX) return;
		// The first clear movement chooses, so that a change of pitch never moves a note in time.
		held.axis ??= held.by === "end" ? "length" : Math.abs(across) > Math.abs(up) ? "time" : "pitch";
		const { part, from } = held.picked;
		if (held.axis === "pitch") {
			const semitones = Math.round(up / SEMITONE_PX);
			const [lead] = notesIn(score, held.picked);
			if (lead === undefined || lead.pitch + semitones < 24 || lead.pitch + semitones > 96) return;
			if (semitones !== held.semitones) props.onPing(lead.pitch + semitones);
			held.semitones = semitones;
			lift(staff, held.picked, semitones, score);
			const on = staffOf(staff, part, lead.start);
			if (on === undefined) return;
			const text = `${pitchName(lead.pitch + semitones)}${semitones === 0 ? "" : ` (${semitones > 0 ? "+" : "−"}${Math.abs(semitones)})`}`;
			setHint({
				x: on.ticks[lead.start - on.from]!,
				y: Math.min(on.top, heightOf(on, lead.pitch + semitones)) - 2 * on.gap,
				text,
			});
			return;
		}
		const over = staffNear(staff, point, part);
		if (over === undefined) return;
		if (held.axis === "length") {
			held.tick = Math.max(from + 1, tickAt(over, point.x - held.grip, true));
			setHint(hintAt(over, Math.max(held.tick, over.from), lengthName(held.tick - from)));
			return;
		}
		held.tick = tickAt(over, point.x - held.grip);
		const first = score.parts[part]!.notes[0]?.start === notesIn(score, held.picked)[0]?.start;
		setHint(hintAt(over, held.tick, first ? t("wholeVoice", beatName(held.tick)) : beatName(held.tick)));
	};

	const onPointerUp = (event: React.PointerEvent<HTMLElement>) => {
		const held = drag.current;
		if (held === null || held.id !== event.pointerId) return;
		letGo();
		const { picked: what, axis, semitones, tick } = held;
		if (axis === "pitch") make((now) => transposed(now, what, semitones));
		if (axis === "time" && tick >= 0) make((now) => movedTo(now, what, tick));
		if (axis === "length" && tick >= 0) make((now) => lasting(now, what, tick - what.from, hand.push));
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
			if (command && key.toLowerCase() === "a" && now.parts.length > 0) onPicked(pickAll(now, 0));
			else return length !== undefined;
			return true;
		}
		const [note] = notesIn(now, picked);
		if (command) {
			switch (key.toLowerCase()) {
				case "a":
					onPicked(pickAll(now, picked.part));
					return true;
				case "x":
				case "c":
					if (note === undefined) return false;
					clipping.current = copied(now, picked);
					if (key.toLowerCase() === "x") make((score) => erased(score, picked));
					return true;
				case "v":
					make(() => pasted(picked, clipping.current));
					return true;
				case "l":
					props.onWord();
					return true;
			}
		}
		if (key === "ArrowUp" || key === "ArrowDown") {
			const by = (key === "ArrowUp" ? 1 : -1) * (shiftKey || command ? 12 : 1);
			make((score) => transposed(score, picked, by), pingFirst);
			return true;
		}
		if (key === "ArrowLeft" || key === "ArrowRight") {
			const by = key === "ArrowRight" ? 1 : -1;
			if (altKey) make((score) => movedTo(score, picked, notesIn(score, picked)[0]!.start + by));
			else {
				const next = shiftKey ? stretch(now, picked, by) : step(now, picked, by);
				onPicked(next);
				if (!shiftKey) pingFirst(next);
			}
			return true;
		}
		if (command || altKey) return false;
		const change = (size: (was: number) => number | null) => {
			make((score) => {
				const [first, more] = notesIn(score, picked);
				const next = size(first !== undefined && more === undefined ? first.length : picked.to - picked.from);
				return next === null || next < 1 ? null : lasting(score, picked, next, hand.push);
			});
			return true;
		};
		if (length !== undefined) return change(() => length);
		if (key === ".") return change(dotted);
		if (key === "]" || key === "[") return change((was) => was + (key === "]" ? 1 : -1));
		if (key === "Backspace" || key === "Delete" || key === "0") {
			make((score) => erased(score, picked));
			return true;
		}
		const pitch = key.length === 1 ? lettered(now, picked, key) : undefined;
		if (pitch === undefined) return false;
		props.onPing(pitch);
		// On a note the letter is its new pitch; on a rest it is a new note, and the next letter goes after it.
		if (note !== undefined) make((score) => transposed(score, { ...picked, to: note.start + 1 }, pitch - note.pitch));
		else make(() => written(picked, pitch, hand.length));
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
function usePicked(root: React.RefObject<HTMLDivElement | null>, picked: Picked | null, svg: string): void {
	const { part, from, to } = picked ?? { part: -1, from: 0, to: 0 };
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new engraving has new signs to mark
	useEffect(() => {
		if (root.current === null || part < 0) return;
		const signs = signsIn(root.current, part, from, to);
		for (const sign of signs) sign.setAttribute("data-held", "");
		return () => {
			for (const sign of signs) sign.removeAttribute("data-held");
		};
	}, [part, from, to, svg]);
}

/** Shows the picked notes `semitones` higher while they are dragged, each on the line or space it would be on. */
function lift(root: HTMLElement, picked: Picked, semitones: number, score: Score): void {
	for (const sign of signsIn(root, picked.part, picked.from, picked.to) as SVGGraphicsElement[]) {
		const note = score.parts[picked.part]?.notes[Number(sign.dataset.index)];
		const staff = staffOf(root, picked.part, Number(sign.dataset.start));
		if (note === undefined || staff === undefined) continue;
		const up = heightOf(staff, note.pitch) - heightOf(staff, note.pitch + semitones);
		// The drawing's own units: a page's pixels over how much the drawing is scaled.
		sign.style.translate = semitones === 0 ? "" : `0 ${-up / (sign.getScreenCTM()?.d || 1)}px`;
	}
}

function noteOf(score: Score, { part, index }: Sign): Note | undefined {
	return index < 0 ? undefined : score.parts[part]?.notes[index];
}

function restOf({ part, start, length }: Sign): Picked {
	return { part, from: start, to: start + length };
}

/** A place as it is counted aloud: `bar 3 · 2 &`. */
export function beatName(start: number): string {
	const at = start % BAR;
	return `bar ${Math.floor(start / BAR) + 1} · ${Math.floor(at / 4) + 1}${["", " e", " &", " a"][at % 4]}`;
}
