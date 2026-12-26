// The whole app, for real: recordings and lines dumped into the library become songs; one opens in a session of its own; the
// person asks the agent (a scripted model) for a longer song, and their open page, a desktop's or a phone's, shows it and
// takes it back with Undo; Extrapolate opens another with the agent already at work. Screenshots go to `PI_ROAM_SHOTS`.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	SHOTS,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { melodyWav, realEngine, SONG } from "./real-engine.ts";

const ROOT = join(import.meta.dirname, "..");

/** Each session's model answers from the start of the script: one script for both, told apart by the song. */
const WORK = `
	const e = tools.beane.earworms.song;
	const [{ thing: song }] = await tools.pi__things__workspace__things({ kind: "beane__earworms__song" });
	const now = await e.read({ song });
	if (now.title === "Test Jingle") {
		const made = await e.version({ song, title: "Peas, bossa" });
		await tools.pi__things__workspace__open({ thing: made.song });
		return made;
	}
	return await e.edit({ song, revision: now.revision, label: "make it a verse", ops: [
		{ op: "copy_bars", from_bar: 1, count: now.bars },
		{ op: "add_voice", name: "Alto", notes: [
			{ bar: 1, at: 0, pitch: "C4", length: 4 }, { bar: 2, at: 0, pitch: "Eb4", length: 20 },
		] },
		{ op: "set_section", bar: 1, name: "Verse" },
		{ op: "set_section", bar: now.bars + 1, name: "Verse again" },
	]});
`;

const HUM = `navigator.mediaDevices.getUserMedia = async () => {
	const context = new AudioContext();
	await context.resume();
	const voice = new OscillatorNode(context, { type: "triangle", frequency: 220 });
	const out = new MediaStreamAudioDestinationNode(context);
	voice.connect(out);
	voice.start();
	return out.stream;
}; true`;

const has = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
const press = (label: string, within = "document") =>
	`[...${within}.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled)`;
const row = (title: string) =>
	`[...document.querySelectorAll("[data-earworms-song]")].find((r) => r.innerText.includes(${JSON.stringify(title)}))`;
const measures = `document.querySelectorAll("[data-earworms-staff] .measure").length`;

for (const [name, viewport] of [
	["desktop", DESKTOP],
	["phone", PHONE],
] as const) {
	it(`takes a scrap from the dump to a longer song and back, on a ${name}`, async (t) => {
		const engine = await realEngine();
		process.env.EARWORMS_URL = engine.url;
		const folder = await mkdtemp(join(tmpdir(), "earworms-roam-"));
		const page = await openPage(
			{ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport, ownServer: "its engine" },
			context,
		);
		t.after(async () => {
			await page.close(context);
			await engine.close();
			await rm(folder, { recursive: true, force: true });
		});
		const { server, browser, as: person } = page;
		const click = async (what: string) => {
			await browser.wait(what);
			await browser.evaluate(`(${what}).click()`);
		};
		const script = [callAnswer("codemode", { code: WORK }), "There."];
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
		await writeFile(join(engine.inbox, "Fridge song.wav"), melodyWav());

		await page.open("/?app=beane.earworms.library");
		await click(press("Bring them in"));
		await browser.wait(`${row("Fridge song")} !== undefined && ${row("Test Jingle")} !== undefined`);
		await browser.type('[placeholder="A line, a title, a bad idea…"]', "Peas are the couch of the garden");
		await click(press("Add"));
		await browser.wait(`${row("Peas are the couch")} !== undefined`);
		await browser.wait(`document.querySelector("[data-earworms-waiting]") === null`);
		// Sung into the page: a synthetic voice on A3 in the microphone's place, the rest as a browser records it.
		await browser.evaluate(HUM);
		await click(press("Sing it"));
		await click(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Done (2 s)")`);
		await browser.wait(`${row("Sung ")} !== undefined`);
		const all = (await (await fetch(`${engine.url}/api/songs`)).json()) as { song: string; title: string }[];
		const { score: hum } = await engine.score(all.find(({ title }) => title.startsWith("Sung "))!.song);
		assert.deepEqual([...new Set(hum.parts[0]!.notes.map(({ pitch }) => pitch))], [57]);
		await browser.screenshot(join(SHOTS, `library-${name}.png`));
		assert.ok((await browser.evaluate<number>("document.documentElement.scrollWidth")) <= viewport.width);

		await click(press("Work on it", row("Fridge song")));
		await browser.wait(`${measures} === 3`);
		await browser.screenshot(join(SHOTS, `song-${name}.png`));
		// The session it opened in, from the page's address: `/w/<pi>/<songbook>/<session>/-/~thing/<thing>`.
		const at = await browser.evaluate<string>("location.pathname");
		const workspace = at.split("/")[4] as WorkspaceId;
		const link = await server.client(person, context);
		await link.root((ctx) => say(workspace, "Make a verse of it.", ctx), context);
		await browser.wait(`${measures} === 6 && ${has("Alto")}`);
		await browser.wait(`document.querySelector('[aria-label="Undo: make it a verse"]') !== null`);
		// Two bars picked, and heard alone.
		await browser.evaluate(
			`document.querySelector('[data-earworms-staff] [data-bar="1"] path').dispatchEvent(new MouseEvent("click", { bubbles: true }))`,
		);
		await browser.wait(has("Bar 2"));
		await browser.evaluate(
			`document.querySelector('[data-earworms-staff] [data-bar="2"] path').dispatchEvent(new MouseEvent("click", { bubbles: true }))`,
		);
		await browser.wait(has("Bars 2 to 3"));
		await browser.screenshot(join(SHOTS, `grown-${name}.png`));
		assert.ok((await browser.evaluate<number>("document.documentElement.scrollWidth")) <= viewport.width);
		await click(`document.querySelector('[aria-label="Undo: make it a verse"]')`);
		await browser.wait(`${measures} === 3`);

		await page.open("/?app=beane.earworms.library");
		await click(press("Extrapolate", row("Test Jingle")));
		await browser.wait(`${has("Speedrun this one")} || ${measures} > 0`);
		await eventually(async () => {
			const songs = (await (await fetch(`${engine.url}/api/songs`)).json()) as {
				title: string;
				version_of: string;
			}[];
			return songs.some(({ title, version_of }) => title === "Peas, bossa" && version_of === "main");
		});
		if (name === "desktop") await browser.wait(has("Peas, bossa"));
		await browser.screenshot(join(SHOTS, `extrapolated-${name}.png`));
		assert.deepEqual((await engine.score()).score, SONG);
		await page.open("/?app=beane.earworms.library");
		await browser.wait(`${row("Peas, bossa")}?.dataset.version === "true"`);
		// The same song opens where it was.
		await click(press("Work on it", row("Fridge song")));
		await browser.wait(`${measures} === 3 && location.pathname === ${JSON.stringify(at)}`);
		assert.deepEqual([browser.errors, server.errors], [[], []]);
	});
}

/** Writes `text` to the agent of session `workspace`, as the person whose link `ctx` is. */
async function say(workspace: WorkspaceId, text: string, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main!, (key) => key !== null, within("its conversation", ctx)))!;
	const feed = await ctx.get(AgentConversation, { session: sessionOf(workspace), conversation: main });
	await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
}

async function eventually(done: () => Promise<boolean>) {
	while (!(await done())) await new Promise((resolve) => setTimeout(resolve, 100));
}
