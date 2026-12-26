// The real Earworms engine for a test: `server.py` from its own checkout (`EARWORMS_DIR`, else the folder beside this one)
// on a free port and an empty data folder, so no test ever reaches the person's own score.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Score } from "../contract.ts";

const DIR = process.env.EARWORMS_DIR ?? fileURLToPath(new URL("../../earworms", import.meta.url));

/** Two voices: a sung-like melody with words, and a written bass. */
export const SONG: Score = {
	title: "Test Jingle",
	bpm: 120,
	parts: [
		{
			clef: "treble",
			name: "Lead",
			audio: null,
			notes: [
				{ pitch: 64, start: 0, length: 4, word: "Eat" },
				{ pitch: 67, start: 4, length: 4, word: "your" },
				{ pitch: 72, start: 8, length: 8, word: "peas" },
			],
		},
		{ clef: "bass", name: "Bass", audio: null, notes: [{ pitch: 48, start: 0, length: 8, word: "" }] },
	],
};

/** The take every test engine has on disk: two seconds of a 220 Hz tone. */
export const TAKE = `${"a".repeat(32)}.wav`;

/** The song with its lead sung (`TAKE`). */
export const SUNG: Score = { ...SONG, parts: SONG.parts.map((part, i) => (i === 0 ? { ...part, audio: TAKE } : part)) };

function toneWav(rate = 24_000, seconds = 2): Buffer {
	const samples = rate * seconds;
	const wav = Buffer.alloc(44 + samples * 2);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(36 + samples * 2, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(rate, 24);
	wav.writeUInt32LE(rate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(samples * 2, 40);
	for (let i = 0; i < samples; i++)
		wav.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 220 * i) / rate)), 44 + i * 2);
	return wav;
}

export type Engine = {
	readonly url: string;
	readonly score: () => Promise<{ revision: string; score: Score }>;
	/** An edit made in Earworms' own page. */
	readonly put: (score: Score) => Promise<void>;
	/** Ends the process, keeping its data: the engine isn't running. */
	readonly stop: () => Promise<void>;
	readonly start: () => Promise<void>;
	readonly close: () => Promise<void>;
};

export async function realEngine(score: Score = SONG): Promise<Engine> {
	const data = await mkdtemp(join(tmpdir(), "earworms-test-"));
	await writeFile(join(data, "score.json"), JSON.stringify(score));
	await writeFile(join(data, TAKE), toneWav());
	const port = await freePort();
	const url = `http://127.0.0.1:${port}`;
	let child: ChildProcess | undefined;
	const read = async () => (await (await fetch(`${url}/api/score`)).json()) as { revision: string; score: Score };
	const start = async () => {
		child = spawn(join(DIR, ".venv/bin/python"), ["server.py"], {
			cwd: DIR,
			env: { ...process.env, EARWORMS_DATA: data, EARWORMS_PORT: String(port), PYTHONDONTWRITEBYTECODE: "1" },
			stdio: "ignore",
		});
		while (
			!(await fetch(`${url}/api/revision`).then(
				(answer) => answer.ok,
				() => false,
			))
		) {
			if (child.exitCode !== null) throw new Error(`Earworms ended with ${child.exitCode}`);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	};
	const stop = async () => {
		const ending = child;
		child = undefined;
		if (ending === undefined || ending.exitCode !== null) return;
		const ended = new Promise((resolve) => ending.once("exit", resolve));
		ending.kill();
		await ended;
	};
	await start();
	return {
		url,
		score: read,
		put: async (next) => {
			const { revision } = await read();
			const answer = await fetch(`${url}/api/score`, {
				method: "PUT",
				headers: { "X-Earworms": "local", "Content-Type": "application/json" },
				body: JSON.stringify({ revision, score: next }),
			});
			if (!answer.ok) throw new Error(await answer.text());
		},
		stop,
		start,
		close: async () => {
			await stop();
			await rm(data, { recursive: true, force: true });
		},
	};
}

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			server.close(() => resolve(typeof address === "object" && address !== null ? address.port : 0));
		});
	});
}
