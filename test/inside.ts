// Reaching into the engine's page, which Pi's page shows in a frame from another address.
import assert from "node:assert/strict";

type FrameTree = { frame: { id: string; url: string }; childFrames?: FrameTree[] };
type Caller = { call(method: string, params: object): Promise<unknown> };

/** Runs `code` in the page at `url`, wherever `browser`'s page shows it, until it answers something true. */
export function insideOf(browser: Caller, url: string) {
	return async (code: string): Promise<unknown> => {
		const end = Date.now() + 10_000;
		for (;;) {
			const { frameTree } = (await browser.call("Page.getFrameTree", {})) as { frameTree: FrameTree };
			const frame = frameTree.childFrames?.find((each) => each.frame.url.startsWith(url));
			if (frame !== undefined) {
				const world = (await browser
					.call("Page.createIsolatedWorld", { frameId: frame.frame.id })
					.catch(() => undefined)) as { executionContextId: number } | undefined;
				const said = (await browser
					.call("Runtime.evaluate", {
						expression: code,
						contextId: world?.executionContextId,
						returnByValue: true,
					})
					.catch(() => undefined)) as { result?: { value?: unknown } } | undefined;
				if (said?.result?.value) return said.result.value;
			}
			if (Date.now() > end) assert.fail(`the engine's page never had: ${code}`);
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	};
}
