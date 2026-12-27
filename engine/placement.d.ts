// The types of `placement.js`, as this plugin uses it.
export type Grid = {
	readonly x: (time: number) => number;
	readonly from: number;
	readonly size: number;
	readonly to: number;
	readonly bar: number;
	readonly left: number;
	readonly right: number;
	readonly gap: number;
	readonly top: number;
	readonly base: number;
	readonly center: number;
	readonly pitchAt: (y: number) => number;
	readonly yAt: (pitch: number, spell?: string) => number;
};
export function geometry(staff: Element, fifths?: number): Grid;
export function slots(
	bar: { from: number; to: number },
	grid: number,
	tuplets?: readonly { start: number; length: number; n: number }[],
): number[];
export function closest(times: readonly number[], x: (time: number) => number, at: number): number;
