// The types of `play.js`, as this plugin uses it.
import type { Score } from "../contract.ts";

export type Plan = readonly {
	readonly bar: number;
	readonly from: number;
	readonly to: number;
	readonly at: number;
	readonly tick: number;
}[];
export function heard(
	score: Score,
	how?: { order?: readonly number[]; bars?: { from: number; to: number } | undefined; speed?: number },
): Plan;
export function seconds(plan: Plan): number;
export function tickAt(plan: Plan, time: number): number;
export function secondAt(plan: Plan, tick: number): number;
export function strike(
	left: Float32Array,
	right: Float32Array,
	rate: number,
	note: { at: number; hold: number; pitch: number; level?: number },
	sound?: string,
): void;
export function render(
	score: Score,
	how: {
		rate: number;
		mode: "notes" | "takes" | "both";
		muted: ReadonlySet<number>;
		plan: Plan;
		takes: ReadonlyMap<string, Float32Array>;
	},
): [Float32Array, Float32Array];
