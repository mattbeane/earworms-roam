# Earworms

A place to dump whatever is stuck in your head, and a partner to make songs of it. Hum into the page, drop in voice memos or
type a line. Each scrap becomes a song with notation, and opens in a session of its own with Pi beside it. It works on the
library of an Earworms engine running on the same Mac. The engine keeps the notes, the recordings and the engraving.

## Use it

1. Get [Earworms](https://github.com/mattbeane/earworms) and open its `Earworms.command`, so the engine answers at
   `http://127.0.0.1:4177`. Its README lists what it needs.
2. Get this plugin, then install it from the Plugins page (**Add plugin**) or a terminal:
   `git clone https://github.com/mattbeane/earworms-roam && pi-roam plugin install ./earworms-roam`.
3. Open **Earworms** from Home.
4. To have full songs made, install ACE Music Flash as the engine's README says.
5. Tell Pi who it's writing with, in your own words, in `~/.config/earworms/about-me.md`: what you play, what shaped your ears.
   Two lines do.

**On the Mac that runs the engine,** the app and a song's pane are Earworms' own page, live: the one Chrome shows at the
engine's address, with everything it has. Its README says how to use it. Inside Pi, **All songs** has two more buttons:
**Work on it with Pi** opens a song beside a conversation, and **Take it three ways** asks Pi for three versions. What Pi
changes shows in the page within a second, and Undo there takes it back.

**Anywhere else** (a phone, another computer) the engine's page can't be reached, so the plugin's own views stand in: a list
to sing, drop and type into, and a staff with the same gestures and keys. People who may only look at a song get that staff
too, to play and not to change.

**Yolo** makes three full songs of whatever a song is so far, with a word of steer if you have one. Pi writes them around your
hook; ACE Music Flash plays them on your Mac for free, at some eight minutes each. Listen, say what you think on their cards,
and then tell Pi what to do with the parts: "the hook of A2, the verse of D3, keep the bridge of C6, and do it all in A's genre."
That is the next option.

**A draft is a guess.** Rhythm is only as right as the tempo, and a melody sung alone often reads at half or double. Tap
along to the recording and draft it again, or tell Pi the tempo. Ask Pi for Workshop, where it hands the music back to you,
or for Speedrun, where it runs with the idea.

Pi tries alternatives as versions, each a song of its own. **Keep this version** makes the first song go that way, as one
step you can undo. Songs' sessions live in a project called Songbook. Set `EARWORMS_URL` in Pi's environment for an engine at
another address.

## What it can't do yet

What Earworms' own page can't is in its `FEATURES.md`. The views that stand in for it elsewhere show and play everything a song
holds, and edit pitches, lengths, places, words and copies of it. For the rest, ask Pi there.

## Develop

Run these with the Node that Pi ships (26.15 or later). The tests start the real engine from `../earworms` (or
`EARWORMS_DIR`) on a free port and an empty data folder; they never touch your songs.

```sh
export PATH="$(ls -d "$HOME/Library/Application Support/Pi/runtime/"*/node/bin | head -1):$PATH"
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`engine/` is a copy of the engine's own score library (every edit, playback, where things are on the engraving), so that Pi, the
page and these views do the same to a song. Run `./sync-engine.sh` after the engine's changes; a test fails until then.

`contract.ts` is the song kind and the library. On the server: `engine-api.ts` speaks to the engine, `song-server.ts` follows
and edits a song, `library-server.ts` the list and the sessions, `store.ts` the histories. `music.ts` is the edits,
`worker.ts` and `partner.ts` the agent's tools and stance. On the page: `engine-frame.tsx` shows the engine's; `library-view.tsx`,
`song-view.tsx`, `staff.tsx`, `palette.tsx` and `player.ts` are what stands in for it.
