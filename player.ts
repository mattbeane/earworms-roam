// Playback in the page, mixed by Earworms' own player (`engine/play.js`), so a song sounds the same in both. A song edited while it plays carries on from the same place; some of its bars can loop alone.

import type { Score } from "./contract.ts";
import { order } from "./engine/edit.js";
import { heard, type Plan, render, secondAt, seconds, strike, tickAt } from "./engine/play.js";

/** What sounds: the notation, the recorded takes (written voices on keys), or both. */
export type Sound = "keys" | "takes" | "both";

export type Options = {
	readonly sound: Sound;
	readonly muted: ReadonlySet<number>;
	readonly loop: boolean;
	/** Only these bars, from 0, the last one included; `null`: the whole song. */
	readonly bars: Bars | null;
};
export type Bars = { readonly from: number; readonly to: number };

export class Player {
	#context: AudioContext | undefined;
	#source: AudioBufferSourceNode | undefined;
	#ping: AudioBufferSourceNode | undefined;
	#startedAt = 0;
	/** The bars as they play, again and again while `#loop`. */
	#plan: Plan = [];
	#loop = false;
	/** The newest `play` or `stop`: a mix that finishes after it is dropped. */
	#turn = 0;
	readonly #takes = new Map<string, Promise<AudioBuffer>>();
	readonly #take: (audio: string) => Promise<ArrayBuffer>;
	readonly #ended: () => void;

	/** `take` fetches a take's WAV; `ended` hears the song reach its end by itself. */
	constructor(take: (audio: string) => Promise<ArrayBuffer>, ended: () => void) {
		this.#take = take;
		this.#ended = ended;
	}

	/** Opens the sound from a press, for a song that is fetched before it plays. */
	wake(): void {
		this.#context ??= new AudioContext({ latencyHint: "interactive" });
		void this.#context.resume();
	}

	/** Plays `score`; `resume` carries on from the place it is at now. Call it from a click: browsers ask for one. */
	async play(score: Score, options: Options, resume = false): Promise<void> {
		this.#turn += 1;
		const turn = this.#turn;
		this.#context ??= new AudioContext({ latencyHint: "interactive" });
		const context = this.#context;
		await context.resume();
		const [buffer, plan] = await this.#mix(context, score, options);
		if (turn !== this.#turn) return;
		const was = resume ? this.position() : undefined;
		const at = was === undefined ? 0 : secondAt(plan, was);
		this.#silence();
		const source = context.createBufferSource();
		source.buffer = buffer;
		source.loop = options.loop;
		source.connect(context.destination);
		source.onended = () => {
			if (this.#source !== source) return;
			this.#source = undefined;
			this.#ended();
		};
		const when = context.currentTime + 0.025;
		source.start(when, at);
		this.#source = source;
		this.#startedAt = when - at;
		this.#plan = plan;
		this.#loop = options.loop;
	}

	/** Sounds one note, for an edit to be heard as it is made. */
	ping(pitch: number): void {
		this.wake();
		const context = this.#context!;
		this.#ping?.stop();
		const source = context.createBufferSource();
		source.buffer = context.createBuffer(2, Math.round(context.sampleRate * 0.4), context.sampleRate);
		const [left, right] = [source.buffer.getChannelData(0), source.buffer.getChannelData(1)];
		strike(left, right, context.sampleRate, { at: 0, hold: 0.25, pitch });
		source.connect(context.destination);
		source.start();
		this.#ping = source;
	}

	/** Where the song is, in sixteenths from its start; `undefined` while nothing plays. */
	position(): number | undefined {
		if (this.#source === undefined || this.#context === undefined) return undefined;
		const played = Math.max(0, this.#context.currentTime - this.#startedAt);
		const length = seconds(this.#plan);
		return tickAt(this.#plan, this.#loop ? played % length : Math.min(played, length - 0.001));
	}

	stop(): void {
		this.#turn += 1;
		this.#silence();
	}

	close(): void {
		this.stop();
		void this.#context?.close();
		this.#context = undefined;
	}

	#silence(): void {
		const source = this.#source;
		this.#source = undefined;
		source?.stop();
	}

	async #mix(context: AudioContext, score: Score, { sound, muted, bars }: Options): Promise<[AudioBuffer, Plan]> {
		// Some bars alone, or all of them as they are heard, repeats followed.
		const plan = heard(score, bars === null ? { order: order(score) } : { bars });
		const names =
			sound === "keys" ? [] : [...new Set(score.parts.flatMap(({ clips }) => clips.map(({ audio }) => audio)))];
		const takes = new Map(
			await Promise.all(
				names.map(async (name) => [name, (await this.#load(context, name)).getChannelData(0)] as const),
			),
		);
		const mode = sound === "keys" ? "notes" : sound;
		const sides = render(score, { rate: context.sampleRate, mode, muted, plan, takes });
		const buffer = context.createBuffer(2, sides[0].length, context.sampleRate);
		sides.forEach((side, i) => {
			buffer.getChannelData(i).set(side);
		});
		return [buffer, plan];
	}

	#load(context: AudioContext, audio: string): Promise<AudioBuffer> {
		const known = this.#takes.get(audio);
		if (known !== undefined) return known;
		const loading = this.#take(audio).then((bytes) => context.decodeAudioData(bytes));
		this.#takes.set(audio, loading);
		loading.catch(() => this.#takes.delete(audio));
		return loading;
	}
}
