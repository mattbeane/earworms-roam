// The score in a real browser over the real engine: the staff shows in the page's ink, Play sounds and marks the
// notes, a recorded take plays, a Viewer can't edit. Edits and Undo on the page: `whole.test.ts`.
import assert from "node:assert/strict";
import { it } from "node:test";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { type LibrarySong, SongKind, SongView } from "../contract.ts";
import { sorted } from "../library-view.tsx";
import { tapped, withTap } from "../taps.ts";

// `npm run test:page` starts the engine (`test/page-engine.ts`) before the browser and the Pi.

it("shows, plays keys and takes, and switches the mode", async () => {
	const page = await componentPage({ as: "participant" });
	page.show(await page.make(SongKind, { name: "Song", input: { song: "main" } }), SongView);
	await page.screen.findByRole("heading", { name: "Test Jingle" });
	assert.equal(document.querySelectorAll("[data-earworms-staff] .note").length > 3, true, "engraved");
	// The page's content policy blocks Verovio's own styles: the lines are there only if ours draw them, in the page's ink.
	const line = getComputedStyle(document.querySelector("[data-earworms-staff] .staff > path")!);
	assert.equal(line.stroke, getComputedStyle(document.querySelector("[data-earworms-staff]")!).color, "staff lines");
	await page.user.click(page.screen.getByRole("button", { name: "Play" }));
	await waitFor(() => assert.ok(document.querySelector(".note[data-lit]") !== null, "a note is marked"));
	await page.user.click(page.screen.getByRole("button", { name: "Stop" }));
	await waitFor(() => assert.ok(document.querySelector(".note[data-lit]") === null, "none is marked"));
	// The recorded take, through the Pi: fetched, decoded and sounding, with no refusal.
	await page.user.click(page.screen.getByRole("button", { name: "Voices" }));
	await page.user.click(page.screen.getByRole("button", { name: "Play" }));
	await waitFor(() => assert.ok(document.querySelector(".note[data-lit]") !== null, "the take plays"));
	assert.equal(page.calls.log.filter(({ method }) => method === "take").length, 1);
	assert.equal(document.querySelector("[data-error-line]")?.textContent ?? "", "");
	await page.user.click(page.screen.getByRole("button", { name: "Stop" }));
	await page.user.click(page.screen.getByRole("button", { name: "Speedrun" }));
	await waitFor(() =>
		assert.equal(page.screen.getByRole("button", { name: "Speedrun" }).getAttribute("aria-pressed"), "true"),
	);
});

it("drags a voice by its first note to the and of 1, its recording along, and Undo takes it back", async () => {
	const page = await componentPage({ as: "participant" });
	page.show(await page.make(SongKind, { name: "Song", input: { song: "main" } }), SongView);
	await page.screen.findByRole("heading", { name: "Test Jingle" });
	// Where each note starts: one off the beat is drawn in pieces, tied.
	const lead = () =>
		[0, 1, 2].map((i) =>
			Number(document.querySelector<SVGElement>(`.note[data-part="0"][data-index="${i}"]`)?.dataset.start),
		);
	const middle = (selector: string) => {
		const box = document.querySelector(selector)!.getBoundingClientRect();
		return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
	};
	const from = middle('.note[data-part="0"][data-index="0"] .notehead');
	const second = middle('.note[data-part="0"][data-index="1"] .notehead');
	const to = { x: (from.x + second.x) / 2, y: from.y };
	const note = document.querySelector('.note[data-part="0"][data-index="0"] .notehead')!;
	const press = (type: string, { x, y }: { x: number; y: number }) =>
		note.dispatchEvent(
			new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, button: 0, clientX: x, clientY: y }),
		);
	// A made-up pointer can't be captured; a real one is.
	const staff = document.querySelector<HTMLElement>("[data-earworms-staff]")!;
	staff.setPointerCapture = () => {};
	press("pointerdown", from);
	press("pointermove", to);
	await page.screen.findByText("Starts in bar 1, on 1 &");
	press("pointerup", to);
	const undo = await page.screen.findByRole("button", { name: "Undo: start Lead at 1.1&" });
	await waitFor(() => assert.deepEqual(lead(), [2, 6, 10]));
	assert.equal(document.querySelector("[data-error-line]")?.textContent ?? "", "");
	await page.user.click(undo);
	await waitFor(() => assert.deepEqual(lead(), [0, 4, 8]));
});

it("gives a Viewer the score and Play, no Undo and no mode", async () => {
	const page = await componentPage({ as: "viewer" });
	page.show(await page.make(SongKind, { name: "Song", input: { song: "main" } }), SongView);
	await page.screen.findByRole("button", { name: "Play" });
	await page.loaded();
	assert.ok(page.screen.queryByRole("button", { name: /Undo/ }) === null);
	assert.ok(page.screen.queryByRole("button", { name: "Workshop" }) === null);
});

it("sorts versions under their song, and the shelf apart", () => {
	const song = (id: string, version_of: string | null = null, shelved = false): LibrarySong => ({
		...{
			title: id,
			bpm: 100,
			bars: 1,
			voices: [],
			words: "",
			note: "",
			heard: "",
			source: null,
			made: 0,
			changed: 0,
		},
		song: id,
		version_of,
		shelved,
	});
	const { shown, shelved } = sorted([song("b2", "b"), song("a"), song("b"), song("c", null, true), song("c2", "c")]);
	assert.deepEqual(
		[shown, shelved].map((list) => list.map(({ song: id }) => id).join(" ")),
		["a b b2 c2", "c"],
	);
});

it("counts tapped tempos, and starts over after a pause", () => {
	const taps = [0, 500, 1000, 1500].reduce<readonly number[]>(withTap, []);
	assert.equal(tapped(taps), 120);
	assert.equal(tapped(withTap(taps, 9000)), undefined);
});
