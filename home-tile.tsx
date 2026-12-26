// The Earworms tile on Home: a beamed pair of notes, opening the library.

import { homePath, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { HomeTileProps, PixelGlyph } from "@earendil-works/pi-roam/v1/web/home";
import { useLayoutEffect } from "react";
import { EarwormsApp } from "./contract.ts";
import { messages } from "./messages.ts";

const NOTES: PixelGlyph = {
	columns: 5,
	cells: [
		[0, 1, "coral"],
		[0, 2, "coral"],
		[0, 3, "coral"],
		[0, 4, "coral"],
		[1, 1, "yellow"],
		[1, 4, "yellow"],
		[2, 1, "yellow"],
		[2, 4, "yellow"],
		[3, 1, "blue"],
		[3, 4, "blue"],
		[4, 0, "blue"],
		[4, 1, "blue"],
		[4, 3, "cyan"],
		[4, 4, "cyan"],
	],
};

export function EarwormsTile({ onTile }: HomeTileProps) {
	const { t } = useMessages(messages);
	const title = t("app");
	useLayoutEffect(() => {
		onTile({ title, glyph: NOTES, path: homePath([], EarwormsApp) });
	}, [onTile, title]);
	return null;
}
