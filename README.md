# Earworms

Your song beside the conversation: see the score, play it, and tell Pi what to change, with an undo you share. It works on
the score of an [Earworms](https://github.com/mattbeane/earworms) engine running on the same machine, and the engine stays
the owner of the notes, the takes and the engraving.

## Use it

1. Open `Earworms.command`, so the engine answers at `http://127.0.0.1:4177`.
2. In a session, choose **+ New → Earworms score**, or ask Pi to open one.
3. Say what you hear: "take the last note down to E", "put a fifth under the first two", "undo that".

**Keys** plays the notation, edits included. **Voices** plays your original takes, which keep the pitch and timing you sang.
The voice buttons mute. While the loop runs, an edit is heard from the same place in the bar. In **Workshop** Pi hands
the music back to you; in **Speedrun** it runs with the idea.

Edits made in Earworms' own page show up within a second and join the same undo history (100 steps, kept across
restarts). Every score thing shows the one engine's score. If you point the engine at another data folder, the first
undo step leads back to the previous folder's song: don't take it.

Set `EARWORMS_URL` in Pi's environment for an engine at another address.

## What the engine can't do yet

It holds one bar of 4/4 on a sixteenth grid, one note at a time per voice, 12 voices. It has no triplets, key signatures,
flats, chord symbols, dynamics or instruments, and one song per data folder. Recording is in Earworms' own page, on
the Mac.

## Develop

Run these with the Node that Pi ships (26.15 or later). The tests start the real engine from `../earworms` (or
`EARWORMS_DIR`) on a free port and an empty data folder; they never touch your score.

```sh
export PATH="$(ls -d "$HOME/Library/Application Support/Pi/runtime/"*/node/bin | head -1):$PATH"
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`contract.ts` is the kind; `engine.ts` the link to the engine and the undo history; `music.ts` the edits; `worker.ts` and
`partner.ts` the agent's tools and stance; `score-view.tsx` and `player.ts` the page.
