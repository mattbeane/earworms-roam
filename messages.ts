// The texts people read.

import { earwormsPlugin } from "./plugin.ts";

export const messages = earwormsPlugin.messages({
	en: {
		kindTitle: "Earworms score",
		view: "Score",
		tickRead: "See and play",
		tickWrite: "Edit",
		play: "Play",
		stop: "Stop",
		loop: "Loop",
		undo: "Undo",
		undoWhat: (what: string) => `Undo: ${what}`,
		redo: "Redo",
		redoWhat: (what: string) => `Redo: ${what}`,
		sound: "What you hear",
		keys: "Keys",
		takes: "Voices",
		both: "Both",
		mode: "How we work",
		workshop: "Workshop",
		speedrun: "Speedrun",
		staff: "Score",
		meter: (bpm: number) => `♩ = ${bpm} · 4/4 · one bar`,
		mute: (name: string) => `Mute ${name}`,
		unmute: (name: string) => `Unmute ${name}`,
		openEngine: "Record or drag notes in Earworms",
		connecting: "Looking for Earworms…",
		offline: (url: string) => `Earworms isn't running at ${url}. Open Earworms.command, and the score appears here.`,
		empty: "No voices yet. Sing one in Earworms, or ask Pi to write a line down.",
		oldTakes: "Voices plays your original takes. Edited notes sound in Keys.",
		changed: "The score changed meanwhile. Look again, then edit.",
		unreachable: "Earworms isn't running.",
		refused: (why: string) => why,
	},
});
