// The whole app, for real: a person writes to a session's agent, the agent (a scripted model) edits the song with its tools,
// and the person's open pages, a desktop's and a phone's, show the new voice and take it back with Undo. Screenshots go to
// `PI_ROAM_SHOTS`.
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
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
import { ScoreKind } from "../contract.ts";
import { realEngine, SONG } from "./real-engine.ts";

const ROOT = join(import.meta.dirname, "..");

/**
 * The plugin's sources in a folder of their own, below `folder`. Pi Roam 1.12's plugin build refuses a built-in's contract
 * (`/v1/sessions`, `/v1/worker/harness`) when the Pi Roam running it lies inside the plugin's own `node_modules`, as the
 * tests' does; a Pi that installed the plugin runs from elsewhere and has no such trouble.
 */
async function sources(folder: string): Promise<string> {
	const to = join(folder, "earworms-roam");
	for (const name of await readdir(ROOT)) {
		if (/\.(ts|tsx|css|json|md)$/.test(name)) await cp(join(ROOT, name), join(to, name));
	}
	return to;
}

const HARMONIZE = `
	const e = tools.beane.earworms.score;
	const [{ thing: score }] = await tools.pi__things__workspace__things({ kind: "beane__earworms__score" });
	const song = await e.read({ score });
	return await e.edit({ score, revision: song.revision, label: "alto under the lead", ops: [
		{ op: "add_voice", name: "Alto", notes: [{ pitch: "C4", at: 0, length: 4 }, { pitch: "Eb4", at: 4, length: 4 }] },
	]});
`;

const title = `document.querySelector("[data-earworms] h1")?.textContent`;
const voices = `document.querySelectorAll("[data-earworms-staff] .staff").length`;

for (const [name, viewport] of [
	["desktop", DESKTOP],
	["phone", PHONE],
] as const) {
	it(`an asked-for harmony shows on a ${name}, and Undo takes it back`, async (t) => {
		const engine = await realEngine();
		process.env.EARWORMS_URL = engine.url;
		const folder = await mkdtemp(join(tmpdir(), "earworms-roam-"));
		const page = await openPage(
			{ plugins: [await sources(folder), TEST_MODEL_PROVIDER], as: owner, viewport, ownServer: "its engine" },
			context,
		);
		t.after(async () => {
			await page.close(context);
			await engine.close();
			await rm(folder, { recursive: true, force: true });
		});
		const { server, browser, as: person } = page;
		const by = { kind: "person", person: person.person } as const;
		const { workspace: home } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const input = { folder: ids.folder(folder) };
			return makeWorkspace(things, Project, { workspace: await things.pi({}, ctx), name: "Songs", input, by }, ctx);
		}, context);
		const script = [callAnswer("codemode", { code: HARMONIZE }), "There's your alto."];
		const provider = await testModelProvider(server, { workspace: home, by: person, script }, context);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const { workspace, thing } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: home, name: "Jingle", input: { model }, by },
				ctx,
			);
			const score = { workspace: made.workspace, name: "Score", input: {}, by };
			return { workspace: made.workspace, thing: (await makeThing(things, ScoreKind, score, ctx)).thing };
		}, context);

		await page.open(`/at/w/${workspace}/t/${thing}`);
		await browser.wait(`${title} === "Test Jingle" && ${voices} === 2`);

		await (await server.client(person, context)).root(async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "" });
			const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace, thing: idOf(AgentKind, row!)! });
			const main = (await until(agent.main!, (key) => key !== null, within("its conversation", ctx)))!;
			const feed = await ctx.get(AgentConversation, { session: sessionOf(workspace), conversation: main });
			const said = { parts: ["Put an alto under that."], whenBusy: "steer" as const, requestId: uuidv7() };
			await withTicks(feed, "send")!.submit(said, ctx);
		}, context);
		await browser.wait(`${voices} === 3`);
		assert.deepEqual(
			(await engine.score()).score.parts[2]!.notes.map((note) => note.pitch),
			[60, 63],
		);
		await browser.screenshot(join(SHOTS, `earworms-${name}.png`));
		assert.ok((await browser.evaluate<number>("document.documentElement.scrollWidth")) <= viewport.width);

		await browser.click('[aria-label="Undo: alto under the lead"]');
		await browser.wait(`${voices} === 2`);
		assert.deepEqual((await engine.score()).score, SONG);
		assert.deepEqual([browser.errors, server.errors], [[], []]);
	});
}
