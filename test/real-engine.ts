// The real Earworms engine for a test: `server.py` from its own checkout (`EARWORMS_DIR`, else the folder beside this one)
// on a free port and an empty data folder, so no test ever reaches the person's own score.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as httpServer, type Server } from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Score } from "../contract.ts";

const DIR = process.env.EARWORMS_DIR ?? fileURLToPath(new URL("../../earworms", import.meta.url));

/** Two voices: a sung-like melody with words, and a written bass. */
export const SONG: Score = {
	title: "Test Jingle",
	bpm: 120,
	bars: 1,
	sections: [],
	parts: [
		{
			clef: "treble",
			name: "Lead",
			clips: [],
			notes: [
				{ pitch: 64, start: 0, length: 4, word: "Eat" },
				{ pitch: 67, start: 4, length: 4, word: "your" },
				{ pitch: 72, start: 8, length: 8, word: "peas" },
			],
		},
		{ clef: "bass", name: "Bass", clips: [], notes: [{ pitch: 48, start: 0, length: 8, word: "" }] },
	],
};

/** The take every test engine has on disk: two seconds of a 220 Hz tone. */
export const TAKE = `${"a".repeat(32)}.wav`;

/** The song with its lead sung (`TAKE`). */
export const SUNG: Score = {
	...SONG,
	parts: SONG.parts.map((part, i) =>
		i === 0 ? { ...part, clips: [{ audio: TAKE, at: 0, start: 0, bars: 1, offset: 0 }] } : part,
	),
};

/** Quarter notes up a scale at 96 beats a minute, a second of room first: a voice memo of three bars. */
export function melodyWav(rate = 24_000): Buffer {
	const beat = 60 / 96;
	const pitches = [57, 59, 61, 62, 64, 66, 68, 69];
	const samples = new Float32Array(Math.round(rate * (1.5 + 12 * beat)));
	for (let i = 0; i < 12; i++) {
		const at = Math.round((1 + i * beat) * rate);
		const frequency = 440 * 2 ** ((pitches[i % 8]! - 69) / 12);
		for (let j = 0; j < (beat - 0.08) * rate; j++)
			samples[at + j] = 0.4 * Math.sin((2 * Math.PI * frequency * j) / rate);
	}
	return wavOf(samples, rate);
}

function toneWav(rate = 24_000, seconds = 2): Buffer {
	return wavOf(
		Float32Array.from({ length: rate * seconds }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / rate)),
		rate,
	);
}

function wavOf(samples: Float32Array, rate: number): Buffer {
	const wav = Buffer.alloc(44 + samples.length * 2);
	wav.write("RIFF", 0);
	wav.writeUInt32LE(36 + samples.length * 2, 4);
	wav.write("WAVEfmt ", 8);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(rate, 24);
	wav.writeUInt32LE(rate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write("data", 36);
	wav.writeUInt32LE(samples.length * 2, 40);
	samples.forEach((value, i) => {
		wav.writeInt16LE(Math.round(value * 32_767), 44 + i * 2);
	});
	return wav;
}

export type Engine = {
	readonly url: string;
	/** The folder recordings are dragged into. */
	readonly inbox: string;
	readonly score: (song?: string) => Promise<{ revision: string; score: Score }>;
	/** An edit made in Earworms' own page. */
	readonly put: (score: Score, song?: string) => Promise<void>;
	/** Ends the process, keeping its data: the engine isn't running. */
	readonly stop: () => Promise<void>;
	readonly start: () => Promise<void>;
	readonly close: () => Promise<void>;
};

export async function realEngine(score: Score = SONG): Promise<Engine> {
	const data = await mkdtemp(join(tmpdir(), "earworms-test-"));
	await writeFile(join(data, "score.json"), JSON.stringify(score));
	await writeFile(join(data, TAKE), toneWav());
	const inbox = join(data, "inbox");
	const flash = await pretendFlash();
	const port = await freePort();
	const url = `http://127.0.0.1:${port}`;
	let child: ChildProcess | undefined;
	const read = async (song = "main") =>
		(await (await fetch(`${url}/api/score?song=${song}`)).json()) as { revision: string; score: Score };
	const start = async () => {
		child = spawn(join(DIR, ".venv/bin/python"), ["server.py"], {
			cwd: DIR,
			env: {
				...process.env,
				EARWORMS_DATA: data,
				EARWORMS_PORT: String(port),
				EARWORMS_INBOX: inbox,
				EARWORMS_VOICE_MEMOS: join(data, "none"),
				PYTHONDONTWRITEBYTECODE: "1",
				// Never the real one: it takes minutes, and all the memory there is.
				EARWORMS_FLASH: process.execPath,
				EARWORMS_FLASH_URL: `http://127.0.0.1:${(flash.address() as AddressInfo).port}`,
			},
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
		inbox,
		score: read,
		put: async (next, song = "main") => {
			const { revision } = await read(song);
			const answer = await fetch(`${url}/api/score?song=${song}`, {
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
			flash.close();
			flash.closeAllConnections();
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

/** ACE Music Flash's service as far as the engine speaks to it: every song is ready at once, and is the same tone. */
async function pretendFlash(): Promise<Server> {
	const events = [{ seq: 1, event: "audio", start: 0, end: 480_000, sample_rate: 48_000 }];
	const server = httpServer((request, response) => {
		request.resume();
		const path = request.url ?? "";
		if (path.endsWith("/mp3")) return response.end(toneWav(24_000, 4));
		response.setHeader("Content-Type", "application/json");
		const answer = path.startsWith("/api/info")
			? { readiness: "ready" }
			: path.includes("/events")
				? { events: path.endsWith("since=0") ? events : [], status: "complete" }
				: { id: "one" };
		response.end(JSON.stringify(answer));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return server;
}
