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
import { earwormsPlugin } from "../plugin.ts";
import { EarwormsStore, HeadsV1, StepsV1, serveStore } from "../store.ts";
import { SUNG } from "./real-engine.ts";

/** `SUNG` as version 1 kept it. */
const OLD = {
	...SUNG,
	parts: SUNG.parts.map((part) => ({ ...part, clips: part.clips.map(({ offset: _, ...clip }) => clip) })),
};
const OldStore = earwormsPlugin.local("store", {
	version: 1,
	params: {},
	members: { fill: method(obj({ song: str() })) },
});
const old = defineFacet((host) => {
	host.serve(OldStore, (_params, self) => {
		const [heads, steps] = [self.table(HeadsV1), self.table(StepsV1)];
		return {
			fill: ({ song }, ctx) =>
				self.tx(async (tx) => {
					tx.put(heads, { song, revision: "r2", score: { ...OLD, title: "Now" }, undo: 1, redo: 0 });
					tx.put(steps, { song, way: "undo", n: 1, label: "drop the lead", score: OLD });
					return null;
				}, ctx),
		};
	});
});

it("keeps the undo steps of version 1, their recordings on their bars", async () => {
	const folder = await mkdtemp(join(tmpdir(), "earworms-store-"));
	try {
		const path = join(folder, "store.db");
		await on(path, old, async (host) => {
			await (await host.get(OldStore, {}, context)).fill({ song: "main" }, context);
		});
		await on(
			path,
			defineFacet((host) => serveStore(host)),
			async (host) => {
				const store = await host.get(EarwormsStore, {}, context);
				const now = { song: "main", revision: "r2", score: SUNG, label: "elsewhere" };
				const ends = await store.seen(now, context);
				assert.deepEqual(ends, { undo: { label: "drop the lead", score: SUNG }, redo: null });
			},
		);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});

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
