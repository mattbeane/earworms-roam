// The Earworms kind on the server: the engine's score and history (`engine.ts`), and how each score's people want to work
// (its mode, a value per thing). The things layer admits; nothing here checks a caller.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { Mode, ScoreKind } from "./contract.ts";
import { EarwormsEngine, serveEngine } from "./engine.ts";
import { earwormsPlugin } from "./plugin.ts";

const ModeOf = earwormsPlugin.thingValue(ScoreKind, "mode", { version: 1, schema: Mode, empty: "workshop" });

export default defineFacet((host) => {
	serveEngine(host);
	thingServer(host, ScoreKind, {
		values: [ModeOf],
		implement: ({ thing, self }) => {
			const engine = self.get(EarwormsEngine, {});
			const mode = ModeOf.at(self, thing);
			return {
				song: () => engine.song,
				history: () => engine.history,
				mode: () => mode.value,
				look: (args, ctx) => engine.look(args, ctx),
				take: (args, ctx) => engine.take(args, ctx),
				edit: (args, ctx) => engine.edit(args, ctx),
				undo: (args, ctx) => engine.undo(args, ctx),
				redo: (args, ctx) => engine.redo(args, ctx),
				setMode: async ({ mode: next }, ctx) => {
					await mode.update(() => next, ctx);
					return null;
				},
			};
		},
	});
});
