# Cribbage: notes for Claude sessions

This repository is meant to be public, so nothing private goes in it. The README covers the rules used and what each file does.

It was modelled on Rackety (`C:\Code\rackety`). The page styles and parts of `js/app.js` started as copies, so a fix to one of those may belong in both.

## Files shared with Rackety

Some files are the same in both games: `js/net.js`, `js/slack.js`, `js/update.js`, `js/qrcode.js`, `tools/dev-server.mjs`, `tools/shared.mjs` and `tests/shared.test.mjs`. What differs between the games goes in `js/game.js`.

- After changing one, run `npm run shared -- copy` to copy it to Rackety, then test, raise `VERSION` if players should have it, and commit in both. `npm test` fails while they differ.
- `npm run shared` lists the differences. Copying replaces the other game's files, so check first that the newer change isn't over there.
- Keep the files where they are. Browsers and GitHub hold on to old copies for some minutes after a push, so a page can briefly mix old and new files. `js/version.js` above all must not move: open copies look for it there.

## Also shared with Rackety

- **The live database and its rules.** They live in Rackety's repository (`database.rules.json`). A room holds `{ v, s }`, and `s` must stay under 20,000 characters. This game's states carry `game: 'cribbage'`, and other codes are refused politely. Rackety doesn't make the same check about ours.
- **Rackety's Admin page** reads `players`, `phase` (`lobby`, `play`, `over`) and `round` from the state, so keep those names.
- **The web address** `willyrk1.github.io`, and so local storage. Keys here start with `cribbage.`; Rackety's are only read, to suggest a name and Slack settings.

## How it works

- Player IDs plus `-off` must stay under 20 characters (a database rule). `presence/ID-off` is when somebody put the page down.
- Phones resend moves when the signal is bad, so an engine action that has already happened returns the state unchanged.
- The two players can be at different stages (`seenBy` in the engine). Screens draw `state()`, this person's view; moves and Slack use `room.state`, the game itself. The card led early (`s.early`) must not reach the dealer's screen, the log or Slack before the dealer has chosen.
- The engine counts all the hands at once (`s.show`); each screen reveals them at its own pace. Don't show `s.score` or `show` log entries before `counted(s)`.
- The table is a size container, and its cards are sized from the height that is left.

## Publishing

- Pushing to `main` updates the live site, <https://willyrk1.github.io/cribbage/>, usually within minutes. There is no build step.
- The version is in three places: `VERSION` in `js/version.js`, `RULES` in `js/engine.js` and `mixed` in `js/app.js`. Change them together (`npm test` checks). A browser that kept an old file is caught by the difference, because old rules under a new number once lost a card.
- Raise `VERSION` in `js/version.js` by 1 with every change players should have, above all to the rules or to what is stored in a game. That is what makes open copies ask to be updated. Never lower it: games remember the highest version that played in them and refuse older ones.
- Each game counts its own versions. A Rackety code opened here carries Rackety's number, so ignore `room.app` unless the state is a Cribbage one.

## Testing

- Test on the local server, never on the live database (`LIVE=1` would use it).
- After changing screens, dragging, layout or syncing, run `npm run play-test` (under a minute) and look at the screenshots it lists. It uses real touch input. It is Chrome, not a phone: it can't prove Safari or a real finger.
