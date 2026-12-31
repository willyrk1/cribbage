# Cribbage: notes for Claude sessions

This repository is meant to be public, so nothing private goes in it. The README covers the rules used and what each file does.

It was modelled on Rackety (`C:\Code\rackety`); `net.js`, `slack.js`, the dev server and the page styles started as copies. A fix to one of those probably belongs in both.

## Shared with Rackety

- **The live database and its rules.** They live in Rackety's repository (`database.rules.json`). A room holds `{ v, s }`, and `s` must stay under 20,000 characters. This game's states carry `game: 'cribbage'`, and other codes are refused politely. Rackety doesn't make the same check about ours.
- **Rackety's Admin page** reads `players`, `phase` (`lobby`, `play`, `over`) and `round` from the state, so keep those names.
- **The web address** `willyrk1.github.io`, and so local storage. Keys here start with `cribbage.`; Rackety's are only read, to suggest a name and Slack settings.

## How it works

- Player IDs plus `-off` must stay under 20 characters (a database rule). `presence/ID-off` is when somebody put the page down.
- Phones resend moves when the signal is bad, so an engine action that has already happened returns the state unchanged.
- The engine counts all the hands at once (`s.show`); each screen reveals them at its own pace. Don't show `s.score` or `show` log entries before `counted(s)`.
- The table is a size container, and its cards are sized from the height that is left.

## Publishing

- Pushing to `main` updates the live site, <https://willyrk1.github.io/cribbage/>, usually within minutes. There is no build step.
- Raise `VERSION` in `js/version.js` by 1 with every change players should have, above all to the rules or to what is stored in a game. That is what makes open copies ask to be updated. Never lower it: games remember the highest version that played in them and refuse older ones.
- Each game counts its own versions. A Rackety code opened here carries Rackety's number, so ignore `room.app` unless the state is a Cribbage one.

## Testing

- Test on the local server, never on the live database (`LIVE=1` would use it).
- After changing screens, dragging, layout or syncing, run `npm run play-test` (under a minute) and look at the screenshots it lists. It uses real touch input. It is Chrome, not a phone: it can't prove Safari or a real finger.
