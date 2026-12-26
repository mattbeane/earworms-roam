// A recording sent to the library in pieces a page may send, in order.

import { CHUNK } from "./contract.ts";

export type Recording = { readonly name: string; readonly recorded: number | null; readonly data: Blob };

type Piece = {
	readonly upload: string;
	readonly name: string;
	readonly recorded: number | null;
	readonly data: string;
	readonly last: boolean;
};

/** Three bytes are four characters of base64: each piece is whole. */
const BYTES = (CHUNK / 4) * 3;

/** Sends `recording`; `send` answers why a piece was refused. Answers why the recording was, or nothing. */
export async function uploaded(
	{ name, recorded, data }: Recording,
	send: (piece: Piece) => Promise<string | undefined>,
): Promise<string | undefined> {
	const upload = crypto.randomUUID();
	for (let at = 0; ; at += BYTES) {
		const last = at + BYTES >= data.size;
		const why = await send({
			upload,
			name: name.slice(-200),
			recorded,
			data: await base64(data.slice(at, at + BYTES)),
			last,
		});
		if (why !== undefined || last) return why;
	}
}

function base64(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
		reader.onerror = () => reject(reader.error ?? new Error("The recording could not be read."));
		reader.readAsDataURL(blob);
	});
}
