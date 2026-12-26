# Earworms

A place to dump whatever is stuck in your head, and a partner to make songs of it. Hum into the page, drop in voice memos or
type a line. Each scrap becomes a song with notation, and opens in a session of its own with Pi beside it. It works on the
library of an Earworms engine running on the same Mac. The engine keeps the notes, the recordings and the engraving.

## Use it

1. Open `Earworms.command`, so the engine answers at `http://127.0.0.1:4177`.
2. Open **Earworms** from Home.
3. **Sing it**, drop recordings on the page, or type a line.
4. **Work on it** opens the song beside a conversation. **Extrapolate** does too, and asks Pi to take it three ways.

**Voice memos.** macOS keeps Voice Memos' folder private. Select memos in Voice Memos and drag them onto the page, or into
`~/Music/Earworms Inbox`, where **Bring them in** takes them all. They also show up by themselves if you give Full Disk
Access to the app that runs the engine. The files are only read.

**A draft is a guess.** Rhythm is only as right as the tempo, and a melody sung alone often reads at half or double. Tap
along to the recording and press **Draft it again**, or tell Pi the tempo.

**In a song.** Click a bar to hear that one, then another to hear up to it. **Keys** plays the notation, edits included.
**Voices** plays your recordings as you sang them. While it loops, an edit is heard from the same place. In **Workshop** Pi
hands the music back to you; in **Speedrun** it runs with the idea.

**Edit by hand**, as in MuseScore or Sibelius. Click a note or a rest to pick it.

| To change | Mouse | Keys |
| --- | --- | --- |
| Pitch | drag up or down | ↑ ↓, with Shift an octave; A to G |
| Length, of a rest too | drag the handle above it, or the palette | 3 4 5 6 7 for 16th to whole, `.` dots, `[` `]` by a 16th |
| Place | drag sideways; a voice's first note takes the voice and its recording along | Option with ← → |
| Which note | click, Shift-click for several | ← →, with Shift for several, ⌘A all |
| Take out, write | Delete; the pencil | Backspace; a letter on a rest; N |
| Words | the word field | ⌘L, Space for the next note, `-` carries the word over |
| The rest | | ⌘C ⌘X ⌘V, ⌘Z ⇧⌘Z, Space plays |

A longer note covers what follows it, and a shorter one leaves a rest. After a changed rest the next note comes in sooner or
later and ends where it did. **Push** moves everything after it along instead, which takes a sung line off its recording.

**Versions.** Pi tries alternatives as versions, each in a tab of its own. **Keep this version** makes the first song go
that way, as one step you can undo.

Edits made in Earworms' own page show up within a second and join the same undo history (100 steps a song, kept across
restarts). Songs' sessions live in a project called Songbook. Set `EARWORMS_URL` in Pi's environment for an engine at
another address.

## What it can't do yet

The engine has no triplets or swing, meters other than 4/4, key signatures, flats, chord symbols, dynamics or
instruments. Singing a part over a song happens in Earworms' own page, on the Mac.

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

`contract.ts` is the song kind and the library. On the server: `engine-api.ts` speaks to the engine, `song-server.ts` follows
and edits a song, `library-server.ts` the list and the sessions, `store.ts` the histories. `music.ts` is the edits,
`worker.ts` and `partner.ts` the agent's tools and stance. On the page: `library-view.tsx`, `song-view.tsx` and `player.ts`.
