// The palette over the staff: lengths, the dot, pushing, the pencil, the size of the staff, and what is picked with its pitch
// and its word. The buttons do what the keys do (`staff.tsx`).

import { Button, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";
import type { Score } from "./contract.ts";
import type { Edits } from "./edits.ts";
import * as E from "./engine/edit.js";
import { messages } from "./messages.ts";
import { pitchName } from "./music.ts";
import styles from "./song.module.css";
import { type Hand, KEYS } from "./staff.tsx";

export function Palette(props: {
	readonly score: Score;
	readonly edits: Edits;
	readonly picked: E.Sel | null;
	readonly onPicked: (picked: E.Sel | null) => void;
	readonly hand: Hand;
	readonly onHand: (hand: Hand) => void;
	readonly zoom: number;
	readonly onZoom: (zoom: number) => void;
	readonly onPing: (pitch: number) => void;
	readonly word: React.RefObject<HTMLInputElement | null>;
}) {
	const { score, edits, picked, onPicked, hand, onHand, zoom, onZoom } = props;
	const { t } = useMessages(messages);
	const notes = picked === null ? [] : E.notesIn(score, picked);
	const single = notes.length === 1 ? notes[0] : undefined;
	// The length to show as chosen: what is picked has, else what the hand writes next.
	const length =
		picked === null || hand.pencil
			? hand.length
			: notes.length === 0
				? E.writtenLength(score, picked, E.q(picked.to - picked.from))
				: notes.every((note) => note.length === notes[0]!.length)
					? E.writtenLength(score, picked, notes[0]!.length)
					: 0;
	const make = (label: string, command: Parameters<Edits["make"]>[1]) => edits.make(label, command, onPicked);
	const last = (size: number) => {
		onHand({ ...hand, length: size });
		if (picked !== null && !hand.pencil) make(t("resized"), (now) => E.lasting(now, picked, size, hand.push));
	};
	const tune = (by: number) => {
		if (picked === null) return;
		edits.make(
			t("tuned"),
			(now) => E.transposed(now, picked, by),
			(next) => {
				onPicked(next);
				const [note] = E.notesIn(edits.latest(), next);
				if (note !== undefined) props.onPing(note.pitch);
			},
		);
	};
	const undotted = [3, 6, 12, 24].includes(length) ? length / 1.5 : length;
	const dot = E.dotted(length);
	return (
		<div
			aria-label={t("palette")}
			className={styles.palette}
			// The keys stay with the staff when a button here is pressed.
			onMouseDown={(event) => {
				if ((event.target as Element).closest("button") !== null) event.preventDefault();
			}}
			role="toolbar"
			tabIndex={-1}
		>
			<div className={styles.bar}>
				{Object.entries(KEYS).map(([key, size]) => (
					<Button
						aria-label={E.lengthName(size)}
						aria-pressed={undotted === size}
						density="compact"
						hierarchy={undotted === size ? "secondary" : "tertiary"}
						key={key}
						onClick={() => last(size)}
						title={t("lengthKey", E.lengthName(size), key)}
					>
						<NoteSign length={size} />
					</Button>
				))}
				<Button
					aria-pressed={undotted !== length}
					density="compact"
					disabled={dot === null}
					hierarchy={undotted !== length ? "secondary" : "tertiary"}
					onClick={() => dot !== null && last(dot)}
					title={t("dotKey")}
				>
					{t("dot")}
				</Button>
				<Button
					aria-pressed={hand.push}
					density="compact"
					hierarchy={hand.push ? "secondary" : "tertiary"}
					onClick={() => onHand({ ...hand, push: !hand.push })}
					title={t("pushHint")}
				>
					{t("push")}
				</Button>
				<Button
					aria-pressed={hand.pencil}
					density="compact"
					hierarchy={hand.pencil ? "secondary" : "tertiary"}
					onClick={() => onHand({ ...hand, pencil: !hand.pencil })}
					title={t("pencilHint")}
				>
					{t("pencil")}
				</Button>
				<Button
					aria-label={t("smaller")}
					density="compact"
					disabled={zoom <= 0.75}
					hierarchy="tertiary"
					onClick={() => onZoom(zoom - 0.25)}
				>
					A−
				</Button>
				<Button
					aria-label={t("larger")}
					density="compact"
					disabled={zoom >= 3}
					hierarchy="tertiary"
					onClick={() => onZoom(zoom + 0.25)}
				>
					A+
				</Button>
			</div>
			<Text className={styles.picked} data-earworms-picked="">
				{picked === null ? t(hand.pencil ? "penReady" : "pickNote") : E.pickedName(score, picked)}
			</Text>
			{/* Always the same height, whatever is picked: the staff below stays under the pointer. */}
			<div className={styles.bar}>
				<Button
					density="compact"
					disabled={notes.length === 0}
					hierarchy="tertiary"
					onClick={() => tune(-1)}
					title={t("downKey")}
				>
					{t("down")}
				</Button>
				<Button
					density="compact"
					disabled={notes.length === 0}
					hierarchy="tertiary"
					onClick={() => tune(1)}
					title={t("upKey")}
				>
					{t("up")}
				</Button>
				<Button
					density="compact"
					disabled={notes.length === 0}
					hierarchy="tertiary"
					onClick={() => picked !== null && make(t("erased"), (now) => E.erased(now, picked))}
					title={t("eraseKey")}
				>
					{t("erase")}
				</Button>
				<Word
					disabled={single === undefined}
					field={props.word}
					key={single === undefined ? "none" : `${picked!.p}:${single.start}`}
					label={single === undefined ? t("wordHint") : t("word", pitchName(single.pitch))}
					onDone={(word, on) => {
						if (picked === null) return;
						make(word === "" ? t("unsung") : t("sang", word), (now) => E.worded(now, picked, word));
						if (on) onPicked(E.step(edits.latest(), picked, 1));
					}}
					placeholder={t("wordHint")}
					word={single?.word ?? ""}
				/>
			</div>
			<details className={styles.meter}>
				<summary>{t("keysTitle")}</summary>
				<ul className={styles.keys}>
					{t("keysList")
						.split("\n")
						.map((line) => (
							<li key={line}>{line}</li>
						))}
				</ul>
			</details>
		</div>
	);
}

/** The picked note's syllable. As in notation programs, Space goes on to the next note, and a hyphen says the word does too. */
function Word(props: {
	readonly disabled: boolean;
	readonly field: React.RefObject<HTMLInputElement | null>;
	readonly word: string;
	readonly label: string;
	readonly placeholder: string;
	readonly onDone: (word: string, on: boolean) => void;
}) {
	const { field, word } = props;
	const going = useRef(false);
	useEffect(() => {
		// The note after the one just worded: its field takes over the typing.
		if (wording.on) {
			wording.on = false;
			field.current?.focus();
			field.current?.select();
		}
	}, [field]);
	const done = (value: string, on: boolean) => {
		going.current = true;
		wording.on = on;
		props.onDone(value.trim().slice(0, 96), on);
	};
	return (
		<input
			aria-label={props.label}
			className={styles.word}
			defaultValue={word}
			disabled={props.disabled}
			maxLength={96}
			onBlur={(event) => {
				if (!going.current && event.currentTarget.value.trim() !== word) done(event.currentTarget.value, false);
				going.current = false;
			}}
			onKeyDown={(event) => {
				const { value } = event.currentTarget;
				if (event.key === " " || event.key === "Tab") done(value, true);
				else if (event.key === "-" && value.trim() !== "") done(`${value.trim()}-`, true);
				else if (event.key === "Enter") event.currentTarget.blur();
				else if (event.key === "Escape") {
					event.currentTarget.value = word;
					event.currentTarget.blur();
				} else return;
				event.preventDefault();
			}}
			placeholder={props.placeholder}
			ref={field}
			size={8}
		/>
	);
}
/** Whether the word field that appears next goes on where the last one left off. */
const wording = { on: false };

/** A note of a length, drawn: the music font of the engraving isn't the page's. */
function NoteSign({ length }: { readonly length: number }) {
	return (
		<svg aria-hidden="true" className={styles.sign} viewBox="0 0 14 22">
			<ellipse
				cx="5"
				cy="18"
				fill={length >= 8 ? "none" : "currentColor"}
				rx="3.9"
				ry="2.7"
				stroke="currentColor"
				strokeWidth="1.4"
				transform="rotate(-20 5 18)"
			/>
			{length === 16 ? null : <path d="M8.9 17V2" stroke="currentColor" strokeWidth="1.3" />}
			{length > 2 ? null : <path d="M8.9 2c.4 3 4 3.6 3.2 8" fill="none" stroke="currentColor" strokeWidth="1.5" />}
			{length > 1 ? null : (
				<path d="M8.9 6.5c.4 3 4 3.6 3.2 8" fill="none" stroke="currentColor" strokeWidth="1.5" />
			)}
		</svg>
	);
}
