// Who the person is as a musician, as they wrote it themselves in `about-me.md` beside Earworms' other settings: what they play,
// what shaped their ears. Without that file the agent knows only what they tell it.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX = 4_000;

export function aboutThem(
	path = process.env.EARWORMS_ABOUT_ME ?? join(homedir(), ".config/earworms/about-me.md"),
): string {
	try {
		return readFileSync(path, "utf8").trim().slice(0, MAX);
	} catch {
		return "";
	}
}
