// The score kind over the real engine: edits land there, undo and redo put back exactly what was, edits made in Earworms'
// own page join the history, and an engine that isn't running is said, not thrown.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { ScoreKind } from "../contract.ts";
import { earwormsPlugin } from "../plugin.ts";
import scoreServer from "../server.ts";
import { type Engine, realEngine, SONG } from "./real-engine.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let engine: Engine;
let k: KindServer<typeof ScoreKind>;
let score: Awaited<ReturnType<typeof k.thingIn>>;
let ann: Awaited<ReturnType<typeof k.person>>;
beforeEach(async () => {
	engine = await realEngine();
	process.env.EARWORMS_URL = engine.url;
	k = await kindServer({ name: earwormsPlugin.name, root: ROOT, server: scoreServer }, ScoreKind, context);
	ann = await k.person("Ann");
	score = await k.thingIn(k.pi);
	await k.role(k.pi, score, { kind: "person", person: ann.person }, "participant");
});
afterEach(async () => {
	try {
		await k?.close();
	} finally {
		await engine?.close();
	}
});

type Ref = Parameters<Parameters<typeof k.holding>[3]>[0];
type Context = Parameters<Parameters<typeof k.holding>[3]>[1];
const holding = (work: (ref: Ref, ctx: Context) => Promise<void>) => k.holding(ann, k.pi, score, work);

async function revisionOf(ref: Ref, ctx: Context): Promise<string> {
	const song = await ref.look!({}, ctx);
	assert.equal(song.kind, "ready");
	return song.kind === "ready" ? song.revision : "";
}

it("edits the engine's score, and undo and redo put back exactly what was", async () => {
	await holding(async (ref, ctx) => {
		const ops = [{ op: "transpose" as const, voice: 1, semitones: -12 }];
		const done = await ref.edit!({ revision: await revisionOf(ref, ctx), label: "drop the lead", ops }, ctx);
		assert.equal(done.did, "drop the lead");
		assert.deepEqual(
			(await engine.score()).score.parts[0]!.notes.map((n) => n.pitch),
			[52, 55, 60],
		);
		await until(ref.history!, (now) => now.undo === "drop the lead", within("the history", ctx));
		assert.equal((await ref.undo!({}, ctx)).did, "drop the lead");
		assert.deepEqual((await engine.score()).score, SONG);
		await until(ref.history!, (now) => now.undo === null && now.redo === "drop the lead", within("undone", ctx));
		await ref.redo!({}, ctx);
		assert.equal((await engine.score()).score.parts[0]!.notes[0]!.pitch, 52);
		await ref.undo!({}, ctx);
		assert.deepEqual(await ref.undo!({}, ctx), { did: null, revision: (await engine.score()).revision });
	});
});

it("refuses an edit at an old revision and an edit the music can't take, changing nothing", async () => {
	await holding(async (ref, ctx) => {
		const old = await revisionOf(ref, ctx);
		const mine = structuredClone(SONG);
		mine.parts[0]!.notes[0]!.pitch = 62;
		await engine.put(mine);
		const up = [{ op: "transpose" as const, voice: 1, semitones: 1 }];
		await assert.rejects(ref.edit!({ revision: old, label: "up", ops: up }, ctx), /changed/);
		const long = [{ op: "change_note" as const, voice: 1, at: 0, length: 16 }];
		await assert.rejects(
			ref.edit!({ revision: await revisionOf(ref, ctx), label: "long", ops: long }, ctx),
			/sounding|past/,
		);
		assert.deepEqual((await engine.score()).score, mine);
	});
});

it("follows an edit made in Earworms by itself, and can undo it", async () => {
	await holding(async (ref, ctx) => {
		await until(ref.song!, (now) => now.kind === "ready", within("the song", ctx));
		const theirs = { ...structuredClone(SONG), title: "Eat Your Beans" };
		await engine.put(theirs);
		await until(ref.song!, (now) => now.kind === "ready" && now.score.title === theirs.title, within("theirs", ctx));
		assert.match((await ref.undo!({}, ctx)).did ?? "", /Earworms/);
		assert.deepEqual((await engine.score()).score, SONG);
	});
});

it("says when the engine isn't running, and comes back with it, the history kept", async () => {
	await holding(async (ref, ctx) => {
		const ops = [{ op: "set_title" as const, title: "Peas" }];
		await ref.edit!({ revision: await revisionOf(ref, ctx), label: "name it", ops }, ctx);
		await engine.stop();
		await until(ref.song!, (now) => now.kind === "offline", within("offline", ctx));
		await assert.rejects(ref.undo!({}, ctx), /isn't running/);
		await engine.start();
		await until(ref.song!, (now) => now.kind === "ready", within("back", ctx));
		assert.equal((await ref.undo!({}, ctx)).did, "name it");
	});
});

it("lets a Viewer see and play, not edit", async () => {
	await k.role(k.pi, score, { kind: "person", person: ann.person }, "viewer");
	await holding(async (ref, ctx) => {
		assert.equal((await ref.look!({}, ctx)).kind, "ready");
		assert.deepEqual([ref.edit, ref.undo, ref.redo, ref.setMode], [undefined, undefined, undefined, undefined]);
	});
});
