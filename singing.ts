// A take sung into the page, on a Mac or a phone: from the press to Done, as the browser records it.

import { useEffect, useRef, useState } from "react";

/** The longest take: what the engine listens to. */
const SECONDS_MAX = 600;

type Take = { readonly recorder: MediaRecorder; readonly stream: MediaStream; keep: boolean };

/** `seconds`: how long it has been singing, `undefined` while it isn't; `blocked`: the browser gave no microphone. */
export function useSinging(onTake: (take: Blob) => void) {
	const [seconds, setSeconds] = useState<number | undefined>();
	const [blocked, setBlocked] = useState(false);
	const take = useRef<Take | undefined>(undefined);
	const asking = useRef(false);

	const end = (keep: boolean) => {
		const current = take.current;
		if (current === undefined) return;
		current.keep = keep;
		take.current = undefined;
		if (current.recorder.state !== "inactive") current.recorder.stop();
		setSeconds(undefined);
	};
	const start = async () => {
		if (asking.current || take.current !== undefined) return;
		asking.current = true;
		setBlocked(false);
		try {
			// As sung: the browser's call processing would bend held notes and cut quiet ones.
			const stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
			});
			const recorder = new MediaRecorder(stream);
			const current: Take = { recorder, stream, keep: false };
			const parts: Blob[] = [];
			recorder.ondataavailable = ({ data }) => parts.push(data);
			recorder.onstop = () => {
				for (const track of stream.getTracks()) track.stop();
				if (current.keep) onTake(new Blob(parts, { type: recorder.mimeType }));
			};
			take.current = current;
			recorder.start();
			setSeconds(0);
		} catch {
			setBlocked(true);
		} finally {
			asking.current = false;
		}
	};
	const running = seconds !== undefined;
	const tick = useRef(0);
	useEffect(() => {
		if (!running) return;
		tick.current = performance.now();
		const timer = setInterval(
			() => setSeconds((now) => (now === undefined ? now : Math.floor((performance.now() - tick.current) / 1000))),
			250,
		);
		return () => clearInterval(timer);
	}, [running]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a take that reached its bound is kept
	useEffect(() => {
		if (seconds !== undefined && seconds >= SECONDS_MAX) end(true);
	}, [seconds]);
	// Leaving the page lets go of the microphone.
	useEffect(
		() => () => {
			const current = take.current;
			take.current = undefined;
			if (current !== undefined && current.recorder.state !== "inactive") current.recorder.stop();
		},
		[],
	);
	return { seconds, blocked, start: () => void start(), done: () => end(true), cancel: () => end(false) };
}
