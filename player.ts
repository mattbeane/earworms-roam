// Playback in the page. The keys sound and the mix follow Earworms' own player (`web/audio.js`: `tine`, `mix`), so a song
// sounds the same in both. A song edited while it plays carries on from the same place; some of its bars can loop alone.

import { BAR, type Score } from "./contract.ts";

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
	/** What plays, in seconds of the song: from `#from` to `#to`, again and again while `#loop`. */
	#from = 0;
	#to = 0;
	/** A sixteenth, in seconds. */
	#tick = 0;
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
		const buffer = await this.#mix(context, score, options);
		if (turn !== this.#turn) return;
		const tick = 15 / score.bpm;
		const from = (options.bars?.from ?? 0) * BAR * tick;
		const to = Math.min(buffer.duration, ((options.bars?.to ?? score.bars - 1) + 1) * BAR * tick);
		const was = resume ? this.position() : undefined;
		const at = was === undefined ? from : was * tick;
		const start = at >= from && at < to - 0.01 ? at : from;
		this.#silence();
		const source = context.createBufferSource();
		source.buffer = buffer;
		source.loop = options.loop;
		source.loopStart = from;
		source.loopEnd = to;
		source.connect(context.destination);
		source.onended = () => {
			if (this.#source !== source) return;
			this.#source = undefined;
			this.#ended();
		};
		const when = context.currentTime + 0.025;
		if (options.loop) source.start(when, start);
		else source.start(when, start, to - start);
		this.#source = source;
		this.#startedAt = when - (start - from);
		this.#from = from;
		this.#to = to;
		this.#tick = tick;
		this.#loop = options.loop;
	}

	/** Sounds one note, for an edit to be heard as it is made. */
	ping(pitch: number): void {
		this.wake();
		const context = this.#context!;
		this.#ping?.stop();
		const source = context.createBufferSource();
		source.buffer = context.createBuffer(1, Math.round(context.sampleRate * 0.4), context.sampleRate);
		tine(source.buffer.getChannelData(0), context.sampleRate, 0, 0.25, pitch);
		source.connect(context.destination);
		source.start();
		this.#ping = source;
	}

	/** Where the song is, in sixteenths from its start; `undefined` while nothing plays. */
	position(): number | undefined {
		if (this.#source === undefined || this.#context === undefined) return undefined;
		const played = Math.max(0, this.#context.currentTime - this.#startedAt);
		const length = this.#to - this.#from;
		return (this.#from + (this.#loop ? played % length : Math.min(played, length - 0.001))) / this.#tick;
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

	async #mix(context: AudioContext, score: Score, { sound, muted }: Options): Promise<AudioBuffer> {
		const tick = 15 / score.bpm;
		const buffer = context.createBuffer(
			1,
			Math.round(context.sampleRate * score.bars * BAR * tick),
			context.sampleRate,
		);
		const out = buffer.getChannelData(0);
		await Promise.all(
			score.parts.map(async ({ clips, notes }, i) => {
				if (muted.has(i)) return;
				if (sound !== "keys") {
					const bar = context.sampleRate * BAR * tick;
					for (const clip of clips) {
						const take = (await this.#load(context, clip.audio)).getChannelData(0);
						const late = clip.offset * context.sampleRate * tick;
						const [from, to] = [Math.round(clip.start * bar - late), Math.round(clip.at * bar)];
						const count = Math.min(Math.round(clip.bars * bar), take.length - from, out.length - to);
						for (let j = Math.max(0, -from); j < count; j++) out[to + j]! += take[from + j]! * 0.72;
					}
				}
				if (sound !== "takes" || clips.length === 0) {
					for (const { start, length, pitch } of notes) {
						tine(out, context.sampleRate, start * tick, length * tick, pitch);
					}
				}
			}),
		);
		let peak = 0;
		for (const value of out) peak = Math.max(peak, Math.abs(value));
		if (peak > 0.9) for (let i = 0; i < out.length; i++) out[i]! *= 0.9 / peak;
		return buffer;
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

/** Adds one struck note to `out`: an electric piano's tine. */
function tine(out: Float32Array, rate: number, offset: number, hold: number, pitch: number): void {
	const frequency = 440 * 2 ** ((pitch - 69) / 12);
	const start = Math.round(rate * offset);
	for (let i = 0; i < (hold + 0.14) * rate && i + start < out.length; i++) {
		const t = i / rate;
		const phase = 2 * Math.PI * frequency * t;
		const envelope = (1 - Math.exp(-t / 0.004)) * Math.exp(-1.55 * t - Math.max(t - hold * 0.86, 0) / 0.035);
		out[i + start]! +=
			0.26 *
			envelope *
			(Math.sin(phase) +
				0.73 * Math.sin(2 * phase) * Math.exp(-2 * t) +
				0.39 * Math.sin(3 * phase) * Math.exp(-3 * t) +
				0.24 * Math.sin(6.02 * phase) * Math.exp(-8 * t));
	}
}
