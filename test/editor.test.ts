// The staff as a hand editor, in the whole app with a real mouse and real keys over the real engine: what a press, a drag, a
// key and the palette each do to the song the engine keeps.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, openPage, owner, PHONE, SHOTS } from "@earendil-works/pi-roam/v1/testing";
import type { Score } from "../contract.ts";
import { realEngine, TAKE } from "./real-engine.ts";

const ROOT = join(import.meta.dirname, "..");
const LINE: Score = {
	title: "Edge",
	bpm: 91.2,
	bars: 2,
	sections: [],
	parts: [
		{
			clef: "auto",
			name: "Melody",
			clips: [{ audio: TAKE, at: 0, start: 0, bars: 2, offset: 0 }],
			notes: [
				{ pitch: 54, start: 0, length: 4, word: "It's" },
				{ pitch: 54, start: 4, length: 2, word: "just" },
				{ pitch: 48, start: 8, length: 4, word: "a" },
				{ pitch: 52, start: 16, length: 8, word: "port" },
			],
		},
	],
};
const MODIFIERS = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
const CODES: Readonly<Record<string, number>> = {
	ArrowLeft: 37,
	ArrowUp: 38,
	ArrowRight: 39,
	ArrowDown: 40,
	Backspace: 8,
	Escape: 27,
};

for (const [name, viewport] of [
	["desktop", DESKTOP],
	["phone", PHONE],
] as const) {
	it(`edits notes and rests as notation programs do, on a ${name}`, async (t) => {
		const engine = await realEngine(LINE);
		process.env.EARWORMS_URL = engine.url;
		const page = await openPage({ plugins: [ROOT], as: owner, viewport, ownServer: "its engine" }, context);
		t.after(async () => {
			await page.close(context);
			await engine.close();
		});
		const { browser, server } = page;
		const line = async () =>
			(await engine.score()).score.parts[0]!.notes.map((n) => `${n.start}+${n.length}:${n.pitch}`).join(" ");
		const becomes = async (want: string) => {
			const end = Date.now() + 8_000;
			while ((await line()) !== want) {
				if (Date.now() > end) assert.equal(await line(), want);
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			// And the page shows it.
			const starts = JSON.stringify(want.split(" ").map((each) => each.split("+")[0]));
			await browser.wait(
				`${starts}.every((s, i) => document.querySelector('.note[data-part="0"][data-index="' + i + '"]')?.dataset.start === s)`,
			);
		};
		const key = async (pressed: string, held: keyof typeof MODIFIERS | "" = "") => {
			const modifiers = held === "" ? 0 : MODIFIERS[held];
			const code = CODES[pressed] ?? pressed.toUpperCase().charCodeAt(0);
			const what = { key: pressed, windowsVirtualKeyCode: code, modifiers };
			const text = pressed.length === 1 && modifiers === 0 ? { text: pressed } : {};
			await browser.call("Input.dispatchKeyEvent", { type: "keyDown", ...what, ...text });
			await browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...what });
		};
		const head = (index: number) => `.note[data-part="0"][data-index="${index}"] .notehead`;
		const middle = async (selector: string) => {
			const { x, y, width, height } = await browser.box(selector);
			return { x: x + width / 2, y: y + height / 2 };
		};
		const picked = (text: string) =>
			browser.wait(`document.querySelector("[data-earworms-picked]").textContent === ${JSON.stringify(text)}`);

		await page.open("/?app=beane.earworms.library");
		const open = `[...document.querySelectorAll("[data-earworms-song] button")].find((b) => b.textContent.trim() === "Work on it")`;
		await browser.wait(open);
		await browser.evaluate(`(${open}).click()`);
		await browser.wait(`document.querySelectorAll("[data-earworms-staff] .note").length >= 4`);

		// Pitch: a drag straight up, two semitones; then the keys, faster than the engine answers.
		const top = (await browser.box("[data-earworms-staff]")).y;
		await browser.click(head(1));
		await picked("F#3 · 8th · 1.2");
		assert.equal((await browser.box("[data-earworms-staff]")).y, top, "the staff stays under the pointer");
		await browser.screenshot(join(SHOTS, `editor-picked-${name}.png`));
		let at = await middle(head(1));
		await browser.drag(head(1), at.x, at.y - 16, async () => {
			assert.match(await browser.text("[data-earworms-spot]"), /G#3 \(\+2\)/);
			await browser.screenshot(join(SHOTS, `editor-pitch-${name}.png`));
		});
		await becomes("0+4:54 4+2:56 8+4:48 16+8:52");
		for (let i = 0; i < 5; i++) await key("ArrowDown");
		await becomes("0+4:54 4+2:51 8+4:48 16+8:52");
		for (let i = 0; i < 6; i++) await key("z", "meta");
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");

		// Length: number keys, the dot, the brackets, the palette and the handle.
		await browser.click(head(2));
		await key("4");
		await becomes("0+4:54 4+2:54 8+2:48 16+8:52");
		await key(".");
		await becomes("0+4:54 4+2:54 8+3:48 16+8:52");
		await key("]");
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");
		await browser.click('[aria-label="half"]');
		await becomes("0+4:54 4+2:54 8+8:48 16+8:52");
		// The staff kept the keys: the palette didn't take them.
		await key("5");
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");
		// The handle at the end of it, dragged to the next beat of the bar's rest.
		await key("4");
		await becomes("0+4:54 4+2:54 8+2:48 16+8:52");
		await browser.wait(`document.querySelector(".rest[data-start='12']") !== null`);
		at = await middle(".rest[data-start='12']");
		await browser.drag("[data-earworms-handle]", at.x, at.y, async () => {
			assert.equal(await browser.text("[data-earworms-spot]"), "quarter");
			await browser.screenshot(join(SHOTS, `editor-length-${name}.png`));
		});
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");

		// A rest: picked, made shorter in place, then with Push.
		await browser.click(".rest[data-start='6']");
		await picked("rest · 8th · 1.2&");
		await browser.screenshot(join(SHOTS, `editor-rest-${name}.png`));
		await key("3");
		await becomes("0+4:54 4+2:54 7+5:48 16+8:52");
		await key("z", "meta");
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");
		// With Push the notes after it move along, as they are.
		await browser.evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Push").click()`);
		await browser.click(".rest[data-start='6']");
		await key("3");
		await becomes("0+4:54 4+2:54 7+4:48 15+8:52");
		await key("z", "meta");
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");
		await browser.evaluate(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Push").click()`);
		// A letter on it writes a note there, as long as the last length used: the 16th's key, pressed above.
		await browser.click(".rest[data-start='6']");
		await key("g");
		await becomes("0+4:54 4+2:54 6+1:55 8+4:48 16+8:52");
		await key("z", "meta");
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");
		// The pencil writes where it is pressed: beat 4, on the middle line.
		await browser.evaluate("document.querySelector('[role=application]').focus()");
		await key("n");
		await key("4");
		await browser.click(".rest[data-start='12']");
		await browser.wait(`document.querySelector('.note[data-start="12"]') !== null`);
		await browser.screenshot(join(SHOTS, `editor-pencil-${name}.png`));
		assert.match(await line(), /12\+2:\d\d/);
		await key("z", "meta");
		await key("Escape");
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");

		// Time: another note moves alone, the first one takes the voice and its recording along.
		at = await middle(".rest[data-start='12']");
		await browser.click(head(2));
		await key("ArrowRight", "alt");
		await becomes("0+4:54 4+2:54 9+4:48 16+8:52");
		await key("z", "meta");
		await becomes("0+4:54 4+2:54 8+4:48 16+8:52");
		const [first, second] = [await middle(head(0)), await middle(head(1))];
		await browser.drag(head(0), (first.x + second.x) / 2, first.y, async () => {
			assert.equal(await browser.text("[data-earworms-spot]"), "bar 1 · 1 & · the whole voice");
		});
		await becomes("2+4:54 6+2:54 10+4:48 18+8:52");
		assert.equal((await engine.score()).score.parts[0]!.clips[0]!.offset, 2);
		await browser.screenshot(join(SHOTS, `editor-moved-${name}.png`));

		// Words: Space goes on to the next note, a hyphen carries the word over.
		await browser.click(head(2));
		await key("l", "meta");
		await browser.wait(`document.activeElement.tagName === "INPUT"`);
		await browser.evaluate("document.activeElement.select()");
		await browser.call("Input.insertText", { text: "re" });
		await key("-");
		await browser.wait(`document.activeElement.tagName === "INPUT" && document.activeElement.value === "port"`);
		await browser.wait(`document.querySelector('[aria-label="Undo: sing “re-”"]') !== null`);

		// Backspace leaves a rest.
		await browser.click(head(1));
		await key("Backspace");
		await becomes("2+4:54 10+4:48 18+8:52");
		assert.ok((await browser.evaluate<number>("document.documentElement.scrollWidth")) <= viewport.width);
		assert.deepEqual([browser.errors, server.errors], [[], []]);
	});
}
