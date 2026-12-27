// Earworms on its own Mac: the app and a song's pane are the engine's page itself, live. A note picked and tuned in it lands
// in the engine; an edit by Pi shows in it; and its "Work on it with Pi" opens the song beside a conversation.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import { realEngine, SUNG } from "./real-engine.ts";

const ROOT = join(import.meta.dirname, "..");

type FrameTree = { frame: { id: string; url: string }; childFrames?: FrameTree[] };

it("is Earworms' own page, in the app and beside a conversation", async (t) => {
	const engine = await realEngine(SUNG);
	process.env.EARWORMS_URL = engine.url;
	const page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP, ownServer: "its engine" }, context);
	t.after(async () => {
		await page.close(context);
		await engine.close();
	});
	const { browser, server } = page;
	/** Runs `code` in the engine's page, wherever Pi's shows it, until it answers something true. */
	const inside = async (code: string): Promise<unknown> => {
		const end = Date.now() + 10_000;
		for (;;) {
			const { frameTree } = (await browser.call("Page.getFrameTree", {})) as { frameTree: FrameTree };
			const frame = frameTree.childFrames?.find((each) => each.frame.url.startsWith(engine.url));
			if (frame !== undefined) {
				const world = (await browser
					.call("Page.createIsolatedWorld", { frameId: frame.frame.id })
					.catch(() => undefined)) as { executionContextId: number } | undefined;
				const said = (await browser
					.call("Runtime.evaluate", {
						expression: code,
						contextId: world?.executionContextId,
						returnByValue: true,
					})
					.catch(() => undefined)) as { result?: { value?: unknown } } | undefined;
				if (said?.result?.value) return said.result.value;
			}
			if (Date.now() > end) assert.fail(`the engine's page never had: ${code}`);
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	};
	const eventually = async (done: () => Promise<boolean>, what: string) => {
		const end = Date.now() + 8_000;
		while (!(await done())) {
			if (Date.now() > end) assert.fail(what);
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	};
	const pitch = async () => (await engine.score()).score.parts[0]!.notes[0]!.pitch;
	const press = (selector: string) => inside(`(document.querySelector(${JSON.stringify(selector)})?.click(), true)`);

	await page.open("/?app=beane.earworms.library");
	await browser.wait(`document.querySelector('[data-earworms-frame="app"]') !== null`);
	await inside(`document.querySelectorAll("#staff .note").length > 3`);
	const box = await browser.box("[data-earworms-frame]");
	assert.equal(await browser.evaluate(`document.querySelector("[data-earworms-stuck]") === null`), true);
	const screen = await browser.evaluate<number>("innerHeight");
	assert.ok(box.height > screen * 0.8, `the page has the room: ${box.height} of ${screen}`);
	// A real press on a real note, through Pi's page, then the keys.
	const at = (await inside(
		`(() => { const r = document.querySelector('.note[data-index="0"][data-part="0"] .notehead').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
	)) as { x: number; y: number };
	for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
		await browser.call("Input.dispatchMouseEvent", {
			type,
			x: box.x + at.x,
			y: box.y + at.y,
			button: "left",
			buttons: 1,
			clickCount: 1,
		});
	}
	await inside(`document.querySelector("#pitch").value === "E4"`);
	await press("#up");
	await eventually(async () => (await pitch()) === 65, "the engine keeps the new pitch");
	await browser.screenshot(join(SHOTS, "frame-app.png"));

	// From the list of songs to a session of its own.
	await press("#openSongs");
	await inside(`document.querySelectorAll("#songList li").length === 1`);
	await browser.screenshot(join(SHOTS, "frame-songs.png"));
	await inside(
		`(([...document.querySelectorAll("#songList button")].find((b) => b.textContent === "Work on it with Pi"))?.click(), true)`,
	);
	await browser.wait(`document.querySelector('[data-earworms-frame="session"]') !== null`);
	await inside(
		`document.querySelector("#title").textContent === "Test Jingle" && !!document.querySelector("#staff .note")`,
	);
	// An edit made elsewhere shows in it by itself.
	const { score } = await engine.score();
	score.parts[0]!.notes[0]!.pitch = 60;
	await engine.put(score);
	await inside(
		`(() => { const note = document.querySelector('.note[data-index="0"][data-part="0"]'); return !document.querySelector("#undo").disabled && !!note; })()`,
	);
	await browser.screenshot(join(SHOTS, "frame-session.png"));
	await press("#undo");
	await eventually(async () => (await pitch()) === 65, "Undo in the page takes back an edit made elsewhere");
	assert.deepEqual([browser.errors, server.errors], [[], []]);
});

it("says so, and offers a reload that mends it, in a window opened before Pi was told it may show the page", async (t) => {
	const engine = await realEngine(SUNG);
	process.env.EARWORMS_URL = engine.url;
	const page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP, ownServer: "its engine" }, context);
	t.after(async () => {
		await page.close(context);
		await engine.close();
	});
	const { browser } = page;
	await page.open("/?app=beane.earworms.library");
	await browser.wait(`document.querySelector("[data-earworms-frame]") !== null`);
	// Such a window keeps the policy it was opened with, which named no engine: here from now on, and the frame loads under it.
	await browser.evaluate(
		`(() => { const old = document.createElement("meta"); old.httpEquiv = "Content-Security-Policy"; old.content = "frame-src 'self' blob:"; document.head.append(old); const frame = document.querySelector("[data-earworms-frame]"); frame.src = frame.src; return true; })()`,
	);
	await browser.wait(`document.querySelector('[data-earworms-stuck="old"]') !== null`);
	await browser.screenshot(join(SHOTS, "frame-stuck.png"));
	await browser.evaluate(
		`(setTimeout(() => document.querySelector("[data-earworms-stuck] button").click(), 50), true)`,
	);
	await browser.wait(
		`document.querySelector("[data-earworms-frame]") !== null && document.querySelector("[data-earworms-stuck]") === null`,
	);
	await new Promise((resolve) => setTimeout(resolve, 7_000));
	assert.equal(await browser.evaluate(`document.querySelector("[data-earworms-stuck]") === null`), true, "it came");
});
