// Edits by hand, one after another. A key held down sends edits faster than the engine answers, so each is applied here at
// once (`latest`), refused here in words when the music can't take it, and sent in turn at the revision the one before made.

import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { packed, type Score } from "./contract.ts";
import type { Made, Sel } from "./engine/edit.js";
import type { SongHeld } from "./song-view.tsx";

type Write = NonNullable<SongHeld["can"]["write"]>;

export type Edits = {
	/** The song with every edit made so far, sent or not. */
	readonly latest: () => Score;
	/**
	 * Makes the edit `command` answers for the latest song, called `label` in the history, and tells `done` what is picked
	 * after it; not when none was made.
	 */
	readonly make: (label: string, command: (score: Score) => Made | null, done?: (next: Sel) => void) => void;
	/** Undo or redo, after the edits still on their way. */
	readonly step: (way: "undo" | "redo") => void;
	readonly error: string | undefined;
};

export function useEdits(write: Write | undefined, score: Score, revision: string): Edits {
	const action = useAction(write);
	const [problem, setProblem] = useState<string | undefined>();
	/** What is ahead of the shown song: `null` once it caught up. */
	const ahead = useRef<{ score: Score; revision: string; out: number } | null>(null);
	const queue = useRef<Promise<unknown>>(Promise.resolve());
	const shown = useRef({ score, revision });
	shown.current = { score, revision };
	// Another revision with nothing on its way: ours arrived, or somebody else's edit did.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new revision is what it waits for
	useEffect(() => {
		if (ahead.current?.out === 0) ahead.current = null;
	}, [revision]);

	const latest = () => ahead.current?.score ?? shown.current.score;
	const send = (call: () => Promise<{ kind: "done"; value: { revision: string } } | { kind: "failed" }>) => {
		const turn = ahead.current!;
		turn.out += 1;
		queue.current = queue.current.then(async () => {
			// An edit before this one failed: this one was made on music that never was.
			if (ahead.current !== turn) return;
			const answer = await call();
			if (answer.kind === "failed") {
				ahead.current = null;
				return;
			}
			turn.revision = answer.value.revision;
			turn.out -= 1;
			if (turn.out === 0 && shown.current.revision === turn.revision) ahead.current = null;
		});
	};
	/** Undos and redos not yet shown: what they bring back isn't known here, so edits after them wait. */
	const stepping = useRef(0);
	const make: Edits["make"] = (label, command, done) => {
		if (write === undefined) return;
		setProblem(undefined);
		try {
			const made = command(latest());
			if (made === null) return;
			ahead.current ??= { ...shown.current, out: 0 };
			const turn = ahead.current;
			const { score: next, sel } = made;
			turn.score = next;
			send(() => action.overlap((ctx) => write.put({ revision: turn.revision, label, score: packed(next) }, ctx)));
			if (sel !== null) done?.(sel);
		} catch (error) {
			// Earworms' library refuses in words, as a plain error.
			if (!(error instanceof Error) || error.constructor !== Error) throw error;
			setProblem(error.message);
		}
	};
	return {
		latest,
		make: (label, command, done) => {
			if (stepping.current === 0) return make(label, command, done);
			queue.current = queue.current.then(() => make(label, command, done));
		},
		step: (way) => {
			if (write === undefined) return;
			setProblem(undefined);
			stepping.current += 1;
			queue.current = queue.current.then(async () => {
				const answer = await action.overlap((ctx) => write[way]({}, ctx));
				if (answer.kind === "done") await shows(() => shown.current.revision === answer.value.revision);
				ahead.current = null;
				stepping.current -= 1;
			});
		},
		error: problem ?? action.error,
	};
}

/** Waits until `there`, two seconds at most: somebody else's edit may have come over it meanwhile. */
async function shows(there: () => boolean): Promise<void> {
	const end = performance.now() + 2_000;
	while (!there() && performance.now() < end) await new Promise((resolve) => setTimeout(resolve, 16));
}
