// Dragging a voice by its first note. The engraving spaces time unevenly, so the places to drop on are read off the notes
// and rests it drew; what lies between two of them is spread evenly.

import { useRef, useState } from "react";
import { BAR } from "./contract.ts";

/** Where a drag is: the sixteenth its note would start on, and where that is on the page. */
export type Spot = { readonly part: number; readonly start: number; readonly x: number; readonly y: number };

/** How far a pointer moves before a press is a drag, in pixels. */
const DRAG_PX = 5;

/** The x of each sixteenth of a bar, 0 to 16, between those `known`; 0 and 16 have to be. */
export function spread(known: ReadonlyMap<number, number>): number[] {
	const places = [...known].sort(([a], [b]) => a - b);
	return Array.from({ length: BAR + 1 }, (_, tick) => {
		const after = places.findIndex(([at]) => at >= tick);
		const [to, right] = places[after]!;
		if (to === tick) return right;
		const [from, left] = places[after - 1]!;
		return left + ((tick - from) / (to - from)) * (right - left);
	});
}

/** The sixteenth of a bar (0 to 15) nearest `x`. */
export function nearest(ticks: readonly number[], x: number): number {
	let best = 0;
	for (let i = 1; i < BAR; i++) if (Math.abs(ticks[i]! - x) < Math.abs(ticks[best]! - x)) best = i;
	return best;
}

/** What to do with a voice's first note on the staff: pointer handlers for it, and where a drag is now. */
export function useFirstNoteDrag(drop: ((part: number, start: number) => void) | undefined) {
	const [spot, setSpot] = useState<Spot | null>(null);
	const held = useRef<{ id: number; part: number; was: number; x: number; y: number; grip: number } | null>(null);
	const now = useRef<Spot | null>(null);
	/** A drag's release is a click on the bar under it too: that one isn't a pick. */
	const dragged = useRef(false);
	const show = (next: Spot | null) => {
		now.current = next;
		setSpot(next);
	};
	const end = () => {
		held.current = null;
		show(null);
	};
	return {
		spot,
		/** Whether the click now arriving ended a drag. */
		wasDrag: () => dragged.current,
		handlers: {
			onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
				dragged.current = false;
				const pressed = (event.target as Element).closest<SVGElement>('.note[data-index="0"]');
				if (drop === undefined || pressed === null || event.button !== 0 || !event.isPrimary) return;
				// A note off the beat is drawn in pieces, tied: it starts where the first one does.
				const same = `.note[data-index="0"][data-part="${pressed.dataset.part}"]`;
				const note = event.currentTarget.querySelector<SVGElement>(same) ?? pressed;
				event.currentTarget.setPointerCapture(event.pointerId);
				held.current = {
					id: event.pointerId,
					part: Number(note.dataset.part),
					was: Number(note.dataset.start),
					x: event.clientX,
					y: event.clientY,
					grip: event.clientX - middle(note),
				};
			},
			onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
				const from = held.current;
				if (from === null || from.id !== event.pointerId) return;
				if (now.current === null && Math.hypot(event.clientX - from.x, event.clientY - from.y) < DRAG_PX) return;
				dragged.current = true;
				show(spotAt(event.currentTarget, from.part, event.clientX - from.grip, event.clientY));
			},
			onPointerUp: (event: React.PointerEvent<HTMLElement>) => {
				const from = held.current;
				if (from === null || from.id !== event.pointerId) return;
				const at = now.current;
				end();
				if (at !== null && at.start !== from.was) drop?.(from.part, at.start);
			},
			onPointerCancel: end,
			onLostPointerCapture: end,
		},
		/** Lets go without moving anything; whether there was a drag. */
		cancel: () => {
			const dragging = now.current !== null;
			end();
			return dragging;
		},
	};
}

/** The place in voice `part` nearest a point of the page. */
function spotAt(root: HTMLElement, part: number, x: number, y: number): Spot | null {
	let best: { staff: SVGElement; away: number } | undefined;
	for (const staff of root.querySelectorAll<SVGElement>(`.staff[data-part="${part}"]`)) {
		const box = lineBox(staff);
		const away = Math.abs((box.top + box.bottom) / 2 - y) + 4 * Math.max(0, box.left - x, x - box.right);
		if (best === undefined || away < best.away) best = { staff, away };
	}
	if (best === undefined) return null;
	const { staff } = best;
	const box = lineBox(staff);
	const from = Number(staff.dataset.bar) * BAR;
	// Every voice of the bar says where its beats are: a bar's rest in one is a busy line in another.
	const known = new Map<number, number>();
	for (const each of staff.closest(".measure")?.querySelectorAll<SVGElement>("[data-start]") ?? []) {
		const tick = Number(each.dataset.start) - from;
		// A rest as long as the bar is drawn in its middle, wherever it starts.
		if (tick < 0 || tick >= BAR || (each.matches(".rest") && Number(each.dataset.length) >= BAR)) continue;
		if (!known.has(tick) || each.matches(".note")) known.set(tick, middle(each));
	}
	const gap = (box.bottom - box.top) / 4;
	if (!known.has(0)) known.set(0, Math.min(box.left + 2 * gap, ...known.values()));
	known.set(BAR, box.right - gap);
	const ticks = spread(known);
	const tick = nearest(ticks, x);
	return { part, start: from + tick, x: ticks[tick]!, y: box.top - 2 * gap };
}

/** The five lines of a staff, on the page. */
function lineBox(staff: SVGElement): { left: number; right: number; top: number; bottom: number } {
	const lines = [...staff.querySelectorAll(":scope > path")].slice(0, 5).map((line) => line.getBoundingClientRect());
	const [first, last] = [lines[0]!, lines.at(-1)!];
	return { left: first.left, right: first.right, top: first.top, bottom: last.bottom };
}

/** The middle of a note's head, or of a rest. */
function middle(each: SVGElement): number {
	const { left, width } = (each.querySelector(".notehead") ?? each).getBoundingClientRect();
	return left + width / 2;
}
