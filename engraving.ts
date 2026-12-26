// Reading places off the engraving. Verovio spaces time unevenly and wraps lines, so where a beat is comes from the notes
// and rests it drew; what lies between two of them is spread evenly. All points are the page's (client) pixels.

import { BAR } from "./contract.ts";

/** A sign on the staff: a note's (`index`, its place in the voice) or a rest's (`index` -1), and the time it stands for. */
export type Sign = { readonly part: number; readonly index: number; readonly start: number; readonly length: number };

/** One bar of one voice, as drawn. */
export type Staff = {
	readonly part: number;
	/** The sixteenth of the song it starts on. */
	readonly from: number;
	/** The x of each of its sixteenths, 0 to 16. */
	readonly ticks: readonly number[];
	readonly top: number;
	readonly bottom: number;
	/** Between two of its lines. */
	readonly gap: number;
	readonly clef: keyof typeof BOTTOM;
};

type Point = { readonly x: number; readonly y: number };

/** The diatonic step of each clef's bottom line, counted from C of octave -1: E4, F3, D3, G2. */
const BOTTOM = { treble: 37, alto: 31, tenor: 29, bass: 25 } as const;
const DEGREES = [0, 2, 4, 5, 7, 9, 11];

/** The diatonic step a pitch is drawn on, spelled with sharps as the engine does: C4 is 35, C#4 too. */
export function stepOf(pitch: number): number {
	return Math.floor(pitch / 12) * 7 + DEGREES.findLastIndex((degree) => degree <= pitch % 12);
}

/** The natural pitch at height `y` of a staff. */
export function pitchAt({ clef, bottom, gap }: Staff, y: number): number {
	const step = BOTTOM[clef] + Math.round(((bottom - y) * 2) / gap);
	return Math.floor(step / 7) * 12 + DEGREES[((step % 7) + 7) % 7]!;
}

/** The height a pitch is drawn at. */
export function heightOf({ clef, bottom, gap }: Staff, pitch: number): number {
	return bottom - ((stepOf(pitch) - BOTTOM[clef]) * gap) / 2;
}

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

/** The staff of voice `part` (any voice's when left out) nearest a point. */
export function staffNear(root: Element, { x, y }: Point, part?: number): Staff | undefined {
	let best: { staff: SVGElement; away: number } | undefined;
	for (const staff of root.querySelectorAll<SVGElement>(
		`.staff${part === undefined ? "" : `[data-part="${part}"]`}`,
	)) {
		const { left, right, top, bottom } = lines(staff);
		const away = Math.abs((top + bottom) / 2 - y) + 4 * Math.max(0, left - x, x - right);
		if (best === undefined || away < best.away) best = { staff, away };
	}
	return best === undefined ? undefined : read(best.staff);
}

/** The staff of voice `part` that `tick` is in; for the end of something (`ends`) a barline belongs to the bar before it. */
export function staffOf(root: Element, part: number, tick: number, ends = false): Staff | undefined {
	const bar = Math.floor((ends ? tick - 1 : tick) / BAR);
	const staff = root.querySelector<SVGElement>(`.staff[data-part="${part}"][data-bar="${bar}"]`);
	return staff === null ? undefined : read(staff);
}

/** The sixteenth of the song nearest `x` on a staff: a start in this bar, or an end (`ends`), which may be its barline. */
export function tickAt({ ticks, from }: Staff, x: number, ends = false, every = 1): number {
	const first = ends ? 1 : 0;
	let best = first;
	for (let i = first; i < BAR + first; i++) {
		if (i % every === 0 && Math.abs(ticks[i]! - x) < Math.abs(ticks[best]! - x)) best = i;
	}
	return from + best;
}

/** The sign under a point, or within `reach` pixels of it. */
export function signAt(root: Element, { x, y }: Point, reach: number): Sign | undefined {
	let best: { sign: SVGElement; away: number } | undefined;
	for (const sign of root.querySelectorAll<SVGElement>(".note[data-start], .rest[data-start]")) {
		const { left, right, top, bottom } = headOf(sign);
		const away = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
		if (away <= reach && (best === undefined || away < best.away)) best = { sign, away };
	}
	if (best === undefined) return undefined;
	const { part, index, start, length } = best.sign.dataset;
	return { part: Number(part), index: Number(index), start: Number(start), length: Number(length) };
}

/** The signs of what a voice does from `from` to `to`: a note held over a barline or a beat has several. */
export function signsIn(root: Element, part: number, from: number, to: number): SVGElement[] {
	return [...root.querySelectorAll<SVGElement>(`.note[data-part="${part}"], .rest[data-part="${part}"]`)].filter(
		({ dataset }) => Number(dataset.start) >= from && Number(dataset.start) < to,
	);
}

function read(staff: SVGElement): Staff {
	const { left, right, top, bottom } = lines(staff);
	const from = Number(staff.dataset.bar) * BAR;
	const gap = (bottom - top) / 4;
	// Every voice of the bar says where its beats are: a bar's rest in one is a busy line in another.
	const known = new Map<number, number>();
	for (const each of staff.closest(".measure")?.querySelectorAll<SVGElement>("[data-start]") ?? []) {
		const tick = Number(each.dataset.start) - from;
		// A rest as long as the bar is drawn in its middle, wherever it starts.
		if (tick < 0 || tick >= BAR || (each.matches(".rest") && Number(each.dataset.length) >= BAR)) continue;
		const box = headOf(each);
		if (!known.has(tick) || each.matches(".note")) known.set(tick, (box.left + box.right) / 2);
	}
	if (!known.has(0)) known.set(0, Math.min(left + 2 * gap, ...known.values()));
	known.set(BAR, right - gap);
	return {
		part: Number(staff.dataset.part),
		from,
		ticks: spread(known),
		top,
		bottom,
		gap,
		clef: staff.dataset.clef as Staff["clef"],
	};
}

/** The five lines of a staff. */
function lines(staff: SVGElement): { left: number; right: number; top: number; bottom: number } {
	const drawn = [...staff.querySelectorAll(":scope > path")].slice(0, 5).map((line) => line.getBoundingClientRect());
	const [first, last] = [drawn[0]!, drawn.at(-1)!];
	return { left: first.left, right: first.right, top: first.top, bottom: last.bottom };
}

/** A note's head, or all of a rest. */
function headOf(sign: SVGElement): DOMRect {
	return (sign.querySelector(".notehead") ?? sign).getBoundingClientRect();
}
