// The Earworms kind on the page: its title and icon, its one view, its place in a session's "+ New", and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { EditIcon, Recommended, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ScoreKind, ScoreView } from "./contract.ts";
import { messages } from "./messages.ts";
import { SCORE_READ, ScoreScreen } from "./score-view.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ScoreKind, {
		title: messages.message("kindTitle"),
		icon: EditIcon,
		views: [
			{
				id: ScoreView,
				title: messages.message("view"),
				area: "main",
				component: ScoreScreen,
				read: SCORE_READ,
				// Another tab shown keeps the loop going.
				keepMounted: true,
			},
		],
	});
	self.contribute(Recommended, [{ place: SessionWorkspace, kinds: [ScoreKind] }]);
	self.contribute(Translations, messages.translations);
});
