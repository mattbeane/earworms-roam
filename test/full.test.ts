// Yolo, for real but for the band: pressed in the engine's page inside Pi's, with a steer. The song opens beside its agent (a
// scripted model), which orders one full song and then another of its parts; both show up in the page, to play and to rate.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, idOf, withTicks } from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { insideOf } from "./inside.ts";
import { realEngine, SONG } from "./real-engine.ts";

const ROOT = join(import.meta.dirname, "..");

const WORK = `
	const e = tools.beane.earworms.song;
	const [{ thing: song }] = await tools.pi__things__workspace__things({ kind: "beane__earworms__song" });
	const hook = { name: "Hook", song: { from_bar: 1, times: 4 }, chords: "C | F G" };
	const bridge = { name: "Bridge", bars: 4, sing: "Pass@A4:8 them@G4:8 z:32 /", chords: "Am | F" };
	const one = { name: "Bossa", style: "bossa nova, soft male singer, nylon guitar", key: "C", bpm: 120, parts: [hook, bridge, hook] };
	await e.make_full_songs({ song, options: [one] });
	const { options: [a] } = await e.full_songs({ song });
	return await e.make_full_songs({ song, options: [
		{ ...one, name: "Bridge first", style: a.style, parts: [{ name: "Bridge", use: "A2" }, { name: "Hook", use: "A1" }] },
	] });
`;

it("makes full songs from a press of Yolo, and one of another's parts", async (t) => {
	const engine = await realEngine();
	process.env.EARWORMS_URL = engine.url;
	const page = await openPage(
		{ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP, ownServer: "its engine" },
		context,
	);
	t.after(async () => {
		await page.close(context);
		await engine.close();
	});
	const { server, browser, as: person } = page;
	const script = [callAnswer("codemode", { code: WORK }), "Listen for the bridge."];
	const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const provider = await testModelProvider(server, { workspace: pi, by: person, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	await (await server.client(person, context)).root(async (ctx) => {
		const defaults = await server.host.root(
			async (root) => (await root.get(OneThing, { kind: SessionDefaultsKind.name })).thing.value,
			context,
		);
		const thing = idOf(SessionDefaultsKind, { thing: defaults, kind: SessionDefaultsKind.name })!;
		const held = await ctx.get(SessionDefaultsKind.contract, { workspace: pi, thing });
		await withTicks(held, "edit")!.setFields({ model }, ctx);
	}, context);
	const inside = insideOf(browser, engine.url);

	await page.open("/?app=beane.earworms.library");
	await inside(`document.querySelector("#yolo")?.hidden === false && !!document.querySelector("#staff .note")`);
	await inside(
		`(document.querySelector("#steer").value = "bossa, please", document.querySelector("#yolo button").click(), true)`,
	);
	await browser.wait(`document.querySelector('[data-earworms-frame="session"]') !== null`);
	await browser.wait(`document.body.innerText.includes("My steer: bossa, please")`);
	const ready = `document.querySelectorAll(".option .full-play").length === 2`;
	await inside(ready);
	assert.equal(
		await inside(`[...document.querySelectorAll('[data-option="B"] .form button')].map((b) => b.textContent).join()`),
		"B1Bridge,B2Hook",
	);
	await inside(`(document.querySelector('[data-option="B"] .says button').click(), true)`);
	await inside(`document.querySelector('[data-option="B"] .says [aria-pressed="true"]') !== null`);
	const { options } = (await (await fetch(`${engine.url}/api/songs/main/full`)).json()) as {
		options: { id: string; rating: string | null }[];
	};
	assert.deepEqual(
		options.map(({ id, rating }) => [id, rating]),
		[
			["A", null],
			["B", "share"],
		],
	);
	await inside(`(document.querySelector("#full").scrollIntoView(), true)`);
	await browser.screenshot(join(SHOTS, "full.png"));
	assert.deepEqual((await engine.score()).score, SONG);
	assert.deepEqual([browser.errors, server.errors], [[], []]);
});
