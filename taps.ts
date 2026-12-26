// A tempo tapped along to a song.

import { useState } from "react";

/** A pause longer than this starts over: slower than any tempo the engine holds. */
const PAUSE_MS = 2_000;

/** The beats a minute of `taps` (times in ms), whole; `undefined` before two. */
export function tapped(taps: readonly number[]): number | undefined {
	if (taps.length < 2) return undefined;
	const beat = (taps.at(-1)! - taps[0]!) / (taps.length - 1);
	return Math.max(45, Math.min(200, Math.round(60_000 / beat)));
}

/** `taps` with one at `now`: the last 16 without a pause between them. */
export function withTap(taps: readonly number[], now: number): readonly number[] {
	return now - (taps.at(-1) ?? now) > PAUSE_MS ? [now] : [...taps, now].slice(-16);
}

export function useTaps() {
	const [taps, setTaps] = useState<readonly number[]>([]);
	return {
		count: taps.length,
		bpm: tapped(taps),
		tap: () => {
			const now = performance.now();
			setTaps((before) => withTap(before, now));
		},
		clear: () => setTaps([]),
	};
}
