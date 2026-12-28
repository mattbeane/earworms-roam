// The song kind over the real engine: edits land there, undo and redo put back exactly what was, edits made in Earworms'
// own page join the history, and an engine that isn't running is said, not thrown.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { packed, SongKind } from "../contract.ts";
import { earwormsPlugin } from "../plugin.ts";
import earwormsServer from "../server.ts";
import { type Engine, realEngine, SONG, SUNG } from "./real-engine.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let engine: Engine;
let k: KindServer<typeof SongKind>;
let score: Awaited<ReturnType<typeof k.thingIn>>;
let ann: Awaited<ReturnType<typeof k.person>>;
beforeEach(async () => {
	engine = await realEngine();
	process.env.EARWORMS_URL = engine.url;
	k = await kindServer({ name: earwormsPlugin.name, root: ROOT, server: earwormsServer }, SongKind, context);
	ann = await k.person("Ann");
	score = await k.thingIn(k.pi, "Song", { song: "main" });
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

it("moves a sung voice by its first note, and the engine keeps where its recording lies", async () => {
	await engine.put(SUNG);
	await holding(async (ref, ctx) => {
		const ops = [{ op: "move_voice" as const, voice: 1, to: { bar: 1, at: 2 } }];
		await ref.edit!({ revision: await revisionOf(ref, ctx), label: "on the and", ops }, ctx);
		const { score: moved } = await engine.score();
		const [lead] = moved.parts;
		assert.deepEqual([lead!.notes.map(({ start }) => start), lead!.clips[0]!.offset, moved.bars], [[2, 6, 10], 2, 2]);
		await ref.undo!({}, ctx);
		assert.deepEqual((await engine.score()).score, SUNG);
	});
});

it("carries everything a score holds, through an edit by hand, Pi's and undo", async () => {
	const rich = {
		...SUNG,
		composer: "M. Beane",
		keys: [{ bar: 0, fifths: -3 }],
		chords: [{ at: 0, text: "Cm7" }],
		signs: [{ bar: 0, ...{ end: 2 } }],
	};
	rich.parts = structuredClone(rich.parts);
	rich.parts[0]!.notes[0]!.marks = ["fermata"];
	await holding(async (ref, ctx) => {
		await ref.put!({ revision: await revisionOf(ref, ctx), label: "dress it", score: packed(rich) }, ctx);
		const kept = (await engine.score()).score;
		assert.deepEqual(kept.parts[0]!.notes[0]!.marks, ["fermata"]);
		const ops = [{ op: "set_lyrics" as const, voice: 1, words: ["Eats"] }];
		await ref.edit!({ revision: await revisionOf(ref, ctx), label: "sing", ops }, ctx);
		const { score: after } = await engine.score();
		assert.equal(after.parts[0]!.notes[0]!.word, "Eats");
		assert.deepEqual({ ...after, parts: [] }, { ...kept, parts: [] });
		await ref.undo!({}, ctx);
		assert.deepEqual((await engine.score()).score, kept);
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
		const long = [{ op: "change_note" as const, voice: 1, bar: 1, at: 0, length: 16 }];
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
		assert.deepEqual((await ref.full!({}, ctx)).options, []);
		assert.equal(ref.orderFull, undefined);
		assert.deepEqual([ref.edit, ref.undo, ref.redo, ref.setMode], [undefined, undefined, undefined, undefined]);
	});
});

it("shares one history between two things showing one song, and calls each step by its own name", async () => {
	const other = await k.thingIn(k.pi, "Same song", { song: "main" });
	await k.role(k.pi, other, { kind: "person", person: ann.person }, "participant");
	await holding(async (ref, ctx) => {
		await k.holding(ann, k.pi, other, async (second, again) => {
			for (const semitones of [1, 2, 3]) {
				const ops = [{ op: "transpose" as const, voice: 1, semitones }];
				const label = `up ${semitones}`;
				await ref.edit!({ revision: await revisionOf(ref, ctx), label, ops }, ctx);
				await until(second.history!, (now) => now.undo === label, within("the other", again));
			}
			assert.equal((await second.undo!({}, again)).did, "up 3");
			assert.equal((await ref.undo!({}, ctx)).did, "up 2");
			assert.equal((await second.undo!({}, again)).did, "up 1");
			assert.deepEqual((await engine.score()).score, SONG);
		});
	});
});

it("tries a version without touching the song, keeps it when asked, and undoes the keeping", async () => {
	await holding(async (ref, ctx) => {
		const { song } = await ref.version!({ title: "Test Jingle, low" }, ctx);
		const version = await k.thingIn(k.pi, "Low", { song });
		await k.role(k.pi, version, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, version, async (low, again) => {
			const ops = [{ op: "transpose" as const, voice: 1, semitones: -12 }];
			await low.edit!({ revision: await revisionOf(low, again), label: "down", ops }, again);
			assert.deepEqual((await engine.score()).score, SONG);
			await low.keep!({}, again);
		});
		const kept = (await engine.score()).score;
		assert.equal(kept.title, SONG.title);
		assert.equal(kept.parts[0]!.notes[0]!.pitch, 52);
		assert.match((await ref.undo!({}, ctx)).did ?? "", /keep “Test Jingle, low”/);
		assert.deepEqual((await engine.score()).score, SONG);
		await assert.rejects(ref.keep!({}, ctx), /version of another/);
	});
});

it("starts a new song of its own when none is named", async () => {
	const fresh = await k.thingIn(k.pi, "New");
	await k.role(k.pi, fresh, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, fresh, async (ref, ctx) => {
		const song = await ref.look!({}, ctx);
		assert.ok(song.kind === "ready" && song.song !== "main" && song.score.parts.length === 0);
	});
});

it("has full songs made, one of parts of another, and puts one on a staff", async () => {
	const style = "dry funk trio";
	const hook = { name: "Hook", song: { from_bar: 1, times: 4 }, chords: "C | F G" };
	const bridge = { name: "Bridge", bars: 4, sing: "Pass@A4:8 them@G4:8", chords: "Am" };
	const ask = { name: "Funk", style, key: "C", bpm: 120, parts: [hook, bridge] };
	await holding(async (ref, ctx) => {
		const { made } = await ref.orderFull!({ options: [ask] }, ctx);
		assert.deepEqual(made, ["A"]);
		const mixed = { ...ask, name: "Both", key: "D", parts: [{ name: "Middle", use: "A2" }, { ...hook }] };
		assert.deepEqual((await ref.orderFull!({ options: [mixed] }, ctx)).made, ["B"]);
		let full = await ref.full!({}, ctx);
		while (full.options.some(({ status }) => status !== "ready")) {
			assert.ok(!full.options.some(({ status }) => status === "failed"), JSON.stringify(full));
			await new Promise((resolve) => setTimeout(resolve, 100));
			full = await ref.full!({}, ctx);
		}
		const [first, second] = full.options;
		assert.deepEqual(
			first!.parts.map(({ part, source, words }) => [part, source, words.split("\n")[0]]),
			[
				["A1", "song", "Eat your peas"],
				["A2", "", "Pass them"],
			],
		);
		assert.deepEqual([second!.parts[0]!.source, second!.parts[0]!.chords.slice(0, 2)], ["A2", "Bm"]);
		await assert.rejects(
			ref.orderFull!({ options: [{ ...ask, parts: [{ name: "What", use: "Q9" }] }] }, ctx),
			/no part Q9/,
		);
		const { song } = await ref.staffFull!({ option: "B", title: "Peas, both" }, ctx);
		const { score: staff } = await engine.score(song);
		assert.deepEqual(
			[staff.title, staff.bars, staff.sections.map(({ name }) => name)],
			["Peas, both", 8, ["Middle", "Hook"]],
		);
		assert.deepEqual((await engine.score()).score, SONG);
	});
});
