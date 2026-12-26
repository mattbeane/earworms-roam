// Earworms' own page, live inside Pi: what Chrome shows at the engine's address is what the app and a song's pane show, so
// there is one Earworms to learn and to change. The engine answers on its own machine alone: anywhere else (a phone, another
// computer) the plugin's own views stand in (`showsEngine`).

import type { Static } from "@earendil-works/pi-roam/v1";
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ErrorLine, useAction, useHeld, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef } from "react";
import { Library, type Opened } from "./contract.ts";
import styles from "./engine-frame.module.css";
import { messages } from "./messages.ts";

const PARAMS = {};
/** Only its calls. */
const READ = [] as const;

/** Whether this page can show the engine's: it is open on the engine's machine, which a touch screen alone never is. */
export function showsEngine(): boolean {
	return onThisMac() && matchMedia("(any-pointer: fine)").matches;
}

/** Whether this page runs on the engine's machine. */
export function onThisMac(): boolean {
	return /^(localhost|127\.0\.0\.1|.+\.localhost)$/.test(location.hostname);
}

/** What the page asks of Pi: a song's session, or that and Pi taking it three ways. */
function askedBy(data: unknown): { extrapolate: boolean; song: string } | undefined {
	if (typeof data !== "object" || data === null) return undefined;
	const { earworms, song } = data as { earworms?: unknown; song?: unknown };
	if (typeof song !== "string" || !/^(main|[0-9a-f]{12})$/.test(song)) return undefined;
	return earworms === "work" || earworms === "extrapolate"
		? { extrapolate: earworms === "extrapolate", song }
		: undefined;
}

export function EngineFrame(props: {
	readonly url: string;
	/** The song to start on; left out, the one the page starts on in Chrome. */
	readonly song?: string;
	/** `session`: beside a conversation about that song, where another song opens its own session. */
	readonly place: "app" | "session";
}) {
	const { url, song, place } = props;
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction();
	const hold = useHeld(Library, PARAMS, READ);
	const library = hold.kind === "ready" ? hold.held.plain : undefined;
	const frame = useRef<HTMLIFrameElement>(null);
	const onMessage = useEffectEvent(async (event: MessageEvent) => {
		if (event.source !== frame.current?.contentWindow || event.origin !== new URL(url).origin) return;
		const asked = askedBy(event.data);
		if (asked === undefined || library === undefined) return;
		const opened = await action.run(
			(ctx): Promise<Static<typeof Opened>> =>
				asked.extrapolate
					? library.extrapolate({ song: asked.song, requestId: uuidv7() }, ctx)
					: library.open({ song: asked.song }, ctx),
		);
		if (opened.kind !== "done") return;
		const { workspace, thing } = opened.value;
		links.open({ kind: "workspace", workspace }, { kind: "app", app: CodingApp, piece: ["~thing", thing] });
	});
	useEffect(() => {
		const listen = (event: MessageEvent) => void onMessage(event);
		addEventListener("message", listen);
		return () => removeEventListener("message", listen);
	}, []);
	const query = new URLSearchParams({ ...(song === undefined ? {} : { song }), in: place });
	return (
		<div className={styles.whole}>
			<ErrorLine text={action.error} />
			<iframe
				// Its microphone and sound are the page's own, asked for as in Chrome.
				allow="microphone; autoplay; clipboard-read; clipboard-write"
				className={styles.frame}
				data-earworms-frame={place}
				ref={frame}
				src={`${url}/?${query}`}
				title={t("app")}
			/>
		</div>
	);
}
