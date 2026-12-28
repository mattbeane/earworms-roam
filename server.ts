// The Earworms plugin on the server: the songs (each thing's link to the engine, `song-server.ts`; its mode, a value per
// thing), the owner's library (`library-server.ts`) and what both keep (`store.ts`). The things layer admits a song's
// holders; nothing here checks a caller.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { Http, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Mode, SongKind } from "./contract.ts";
import { engineUrl, newSong } from "./engine-api.ts";
import { serveLibrary } from "./library-server.ts";
import { earwormsPlugin } from "./plugin.ts";
import { refusal, SongLink, serveSongs } from "./song-server.ts";
import { EarwormsStore, serveStore } from "./store.ts";

const ModeOf = earwormsPlugin.thingValue(SongKind, "song-mode", { version: 1, schema: Mode, empty: "workshop" });

export default defineFacet((host) => {
	serveStore(host);
	serveSongs(host);
	serveLibrary(host);
	// Pi's page may frame the engine's, and nothing else of that machine.
	contribute(host, earwormsPlugin.id("page"), (self) => {
		self.contribute(Http, { csp: { "frame-src": [new URL(engineUrl()).origin] } });
	});
	thingServer(host, SongKind, {
		values: [ModeOf],
		implement: ({ thing, self }) => {
			const link = self.get(SongLink, { thing });
			const mode = ModeOf.at(self, thing);
			return {
				song: () => link.song,
				history: () => link.history,
				mode: () => mode.value,
				look: (args, ctx) => link.look(args, ctx),
				take: (args, ctx) => link.take(args, ctx),
				edit: (args, ctx) => link.edit(args, ctx),
				put: (args, ctx) => link.put(args, ctx),
				redraft: (args, ctx) => link.redraft(args, ctx),
				undo: (args, ctx) => link.undo(args, ctx),
				redo: (args, ctx) => link.redo(args, ctx),
				version: (args, ctx) => link.version(args, ctx),
				keep: (args, ctx) => link.keep(args, ctx),
				full: (args, ctx) => link.full(args, ctx),
				orderFull: (args, ctx) => link.orderFull(args, ctx),
				actFull: (args, ctx) => link.actFull(args, ctx),
				staffFull: (args, ctx) => link.staffFull(args, ctx),
				setMode: async ({ mode: next }, ctx) => {
					await mode.update(() => next, ctx);
					return null;
				},
			};
		},
		/** Which of the engine's songs it shows: the one named, else a new one. */
		making: async ({ thing, input }, ctx) => {
			const song = input.song ?? (await newSong(engineUrl(), {}).catch(refusal));
			await (await ctx.get(EarwormsStore, {})).bind({ thing, song }, ctx);
			return undefined;
		},
		/** The song itself stays in the library. */
		deleted: async (thing, ctx) => {
			await (await ctx.get(EarwormsStore, {})).unbind({ thing }, ctx);
		},
	});
});
