// The Earworms plugin on the page: the song kind (its title and icon, its one view, its place in a session's "+ New"), the
// library app and its tile on Home, and its texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { appView, MonitoringIcon, Recommended, thingPage } from "@earendil-works/pi-roam/v1/web";
import { homePart } from "@earendil-works/pi-roam/v1/web/home";
import { EarwormsApp, SongKind, SongView } from "./contract.ts";
import { EarwormsTile } from "./home-tile.tsx";
import { LibraryApp } from "./library-view.tsx";
import { messages } from "./messages.ts";
import { earwormsPlugin } from "./plugin.ts";
import { SONG_READ, SongScreen } from "./song-view.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, SongKind, {
		title: messages.message("kindTitle"),
		icon: MonitoringIcon,
		views: [
			{
				id: SongView,
				title: messages.message("view"),
				area: "main",
				component: SongScreen,
				read: SONG_READ,
				// Another tab shown keeps the loop going.
				keepMounted: true,
			},
		],
	});
	appView(self, { id: EarwormsApp, title: messages.message("app"), icon: MonitoringIcon, component: LibraryApp });
	homePart(self, { slot: "tile", part: earwormsPlugin.id("tile"), component: EarwormsTile });
	self.contribute(Recommended, [{ place: SessionWorkspace, kinds: [SongKind] }]);
	self.contribute(Translations, messages.translations);
});
