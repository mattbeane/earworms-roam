// The histories' tables across their versions: what version 1 kept is still there to undo.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type Facet,
	type Host,
	method,
	obj,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
	str,
} from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { packed } from "../contract.ts";
import { earwormsPlugin } from "../plugin.ts";
import { EarwormsStore, HeadsV1, HeadsV2, StepsV1, StepsV2, serveStore } from "../store.ts";
import { SUNG } from "./real-engine.ts";

/** `SUNG` as version 1 kept it: its recordings on their bars. */
const V1 = {
	...SUNG,
	parts: SUNG.parts.map((part) => ({ ...part, clips: part.clips.map(({ offset: _, ...clip }) => clip) })),
};
/** As version 2 did: one of them late by an eighth. */
const LATE = {
	...SUNG,
	parts: SUNG.parts.map((part) => ({ ...part, clips: part.clips.map((clip) => ({ ...clip, offset: 2 })) })),
};
const OldStore = earwormsPlugin.local("store", {
	version: 1,
	params: {},
	members: { fill: method(obj({ song: str() })) },
});
/** The store as the plugin's version `from` served it. */
const old = (from: 1 | 2) =>
	defineFacet((host) => {
		host.serve(OldStore, (_params, self) => {
			const row = { revision: "r2", undo: 1, redo: 0 };
			const step = { way: "undo", n: 1, label: "drop the lead" };
			if (from === 1) {
				const [heads, steps] = [self.table(HeadsV1), self.table(StepsV1)];
				return {
					fill: ({ song }, ctx) =>
						self.tx(async (tx) => {
							tx.put(heads, { song, ...row, score: { ...V1, title: "Now" } });
							tx.put(steps, { song, ...step, score: V1 });
							return null;
						}, ctx),
				};
			}
			const [heads, steps] = [self.table(HeadsV2), self.table(StepsV2)];
			return {
				fill: ({ song }, ctx) =>
					self.tx(async (tx) => {
						tx.put(heads, { song, ...row, score: { ...LATE, title: "Now" } });
						tx.put(steps, { song, ...step, score: LATE });
						return null;
					}, ctx),
			};
		});
	});

for (const [from, kept] of [
	[1, SUNG],
	[2, LATE],
] as const) {
	it(`keeps the undo steps of version ${from}`, async () => {
		const folder = await mkdtemp(join(tmpdir(), "earworms-store-"));
		try {
			const path = join(folder, "store.db");
			await on(path, old(from), async (host) => {
				await (await host.get(OldStore, {}, context)).fill({ song: "main" }, context);
			});
			await on(
				path,
				defineFacet((host) => serveStore(host)),
				async (host) => {
					const store = await host.get(EarwormsStore, {}, context);
					const now = { song: "main", revision: "r2", score: packed(SUNG), label: "elsewhere" };
					const ends = await store.seen(now, context);
					assert.deepEqual(ends, { undo: { label: "drop the lead", score: kept }, redo: null });
					// What a score holds since goes in and comes out whole.
					const rich = { ...SUNG, keys: [{ bar: 0, fifths: -3, minor: true }], swing: 67 };
					await store.did({ song: "main", revision: "r3", score: packed(rich), label: "in C minor" }, context);
					const after = await store.did(
						{ song: "main", revision: "r4", score: packed(SUNG), label: "back" },
						context,
					);
					assert.deepEqual(after.undo, { label: "back", score: rich });
				},
			);
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});
}

async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: earwormsPlugin.name, facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
