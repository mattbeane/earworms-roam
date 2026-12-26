// Preloaded by `npm run test:page`: the engine the page tests' Pi talks to, up before it starts.
import { realEngine, SUNG } from "./real-engine.ts";

const engine = await realEngine(SUNG);
process.env.EARWORMS_URL = engine.url;
process.once("exit", () => void engine.stop());
