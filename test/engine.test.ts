// The copy of Earworms' score library is the engine's own, so that Pi and the page do the same to a song.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";

const ENGINE = process.env.EARWORMS_DIR ?? join(import.meta.dirname, "../../earworms");

it("is the engine's score library, to the letter (else run ./sync-engine.sh)", async () => {
	for (const file of ["edit.js", "placement.js", "play.js"]) {
		const [ours, theirs] = await Promise.all([
			readFile(join(import.meta.dirname, "../engine", file), "utf8"),
			readFile(join(ENGINE, "web", file), "utf8"),
		]);
		assert.ok(ours === theirs, file);
	}
});
