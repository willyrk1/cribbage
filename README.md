# Cribbage

Cribbage for two people, played in a phone or computer browser. No accounts, nothing to install. A sister to [Rackety](https://github.com/willyrk1/rackety).

One person taps **Start a new game** and sends the link. The other taps it and types their name.

## Putting it online

1. Create a **public** GitHub repository and push this folder to it.
2. In the repository: **Settings → Pages → Deploy from a branch → `main` / `(root)` → Save**.

There is no database to set up. Games are kept in Rackety's Firebase database, next to Rackety's own (the address is in `config.js`), and its rules already allow it. Rackety's README explains how that was made.

Rackety's **Admin** page lists these games too and can deactivate them.

## Slack notifications (optional)

In a game, open **☰ → Slack notifications**. If this device has set up Slack in Rackety, the form is already filled in; check it and press **Save**. Rackety's README explains how to get a webhook address. **Never put the address in this repository.**

It posts only when the game is waiting for somebody who has closed the page, locked their phone or switched away, so playing together makes no noise.

## If someone drops out

- **Lost signal, locked phone, closed browser:** open the link again. The device remembers who they are.
- **Different phone or browser:** open the link and tap your name.
- **Gone for good:** tap their name to remove them. That stops the game, and somebody else can join.

## Rules used

- Six cards each, two to the crib, first to 121. The low cut deals first, and the loser deals the next game.
- All counting is automatic, including "go", so there is no muggins (claiming points somebody missed).
- 31 is 2 points. The last card, or the last before a go, is 1. A jack turned up is 2 to the dealer.
- A four-card flush counts in the hand but not in the crib, which needs all five.
- The first to reach 121 wins at once. Losing with 90 or less is a skunk, and 60 or less a double skunk. Each still counts as one game.

## Good to know

This is built for people who trust each other. Anyone with a game's link can open it, and a determined person could use browser developer tools to see the other hand.

## Developing

`npm run dev` serves the game at <http://localhost:5179> with an in-memory stand-in for Firebase. To play as two people on one computer, open `localhost:5179` and `127.0.0.1:5179`.

`npm test` checks the rules. `npm run play-test` has two headless phones play each other in Chrome.

`js/engine.js` is the rules, `js/net.js` the syncing, `js/app.js` the screens, `js/board.js` the scoreboard, `js/motion.js` the animation, `js/slack.js` the Slack messages. `js/qrcode.js` is qrcode-generator 1.4.4 by Kazuhiko Arase (MIT).
