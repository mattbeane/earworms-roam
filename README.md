# Earworms

A place to dump whatever is stuck in your head, and a partner to make songs of it. Hum into the page, drop in voice memos or
type a line. Each scrap becomes a song with notation, and opens in a session of its own with Pi beside it. It works on the
library of an Earworms engine running on the same Mac. The engine keeps the notes, the recordings and the engraving.

## Use it

1. Open `Earworms.command`, so the engine answers at `http://127.0.0.1:4177`.
2. Open **Earworms** from Home.

**On the Mac that runs the engine,** the app and a song's pane are Earworms' own page, live: the one Chrome shows at the
engine's address, with everything it has. Its README says how to use it. Inside Pi, **All songs** has two more buttons:
**Work on it with Pi** opens a song beside a conversation, and **Take it three ways** asks Pi for three versions. What Pi
changes shows in the page within a second, and Undo there takes it back.

**Anywhere else** (a phone, another computer) the engine's page can't be reached, so the plugin's own views stand in: a list
to sing, drop and type into, and a staff with the same gestures and keys. People who may only look at a song get that staff
too, to play and not to change.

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
