# Cribbage

Cribbage for two people, played in a phone or computer browser. No accounts, nothing to install. A sister to [Rackety](https://github.com/willyrk1/rackety).

One person taps **Start a new game** and sends the link. The other taps it and types their name.

## Putting it online

1. Create a **public** GitHub repository and push this folder to it.
2. In the repository: **Settings → Pages → Deploy from a branch → `main` / `(root)` → Save**.

There is no database to set up. Games are kept in Rackety's Firebase database, next to Rackety's own (the address is in `config.js`), and its rules already allow it. Rackety's README explains how that was made.

Rackety's **Admin** page lists these games too and can deactivate them.

## Slack notifications (optional)

Each channel has its own webhook address. One Slack app can have several, so the app made for Rackety will do. Its messages carry that app's name; make a second app if you want them to come from "Cribbage".

1. At <https://api.slack.com/apps>, open the app, then **Incoming Webhooks → Add New Webhook**. Pick the Cribbage channel, allow it, and copy the new address.
2. In a game, open **☰ → Slack notifications** and paste it. If this device has set up Slack in Rackety, the member IDs are already filled in.
3. Send a test message, then press **Save**. That device adds the same settings to every new game it starts.

**Never put the address in this repository**: Slack switches off addresses it finds in public.

It posts only when the game is waiting for somebody who has closed the page, locked their phone or switched away, so playing together makes no noise. Somebody who leaves within a minute and a half of the other's move, without making theirs, is told too, as long as the other still has the game open. There is one message for each time somebody is away.

## If someone drops out

- **Lost signal, locked phone, closed browser:** open the link again. The device remembers who they are.
- **Different phone or browser:** open the link and tap your name.
- **Gone for good:** tap their name to remove them. That stops the game, and somebody else can join.

## Updates

When there's a new version, anyone with an older copy open sees **Time to update** and one button to press. The game asks the site when it opens, when you come back to it and every 5 minutes, and waits while a card is lifted. As soon as somebody plays with the new version, older copies can't move in that game.

## Rules used

- Six cards each, two to the crib, first to 121. The low cut deals first, and the loser deals the next game.
- When a player has only one card they can play, it is played for them, because there is nothing to choose.
- All counting is automatic, including "go", so there is no muggins (claiming points somebody missed).
- 31 is 2 points. The last card, or the last before a go, is 1. A jack turned up is 2 to the dealer.
- A four-card flush counts in the hand but not in the crib, which needs all five.
- The first to reach 121 wins at once. Losing with 90 or less is a skunk, and 60 or less a double skunk. Each still counts as one game.

## No waiting

The two screens can be at different stages:

- Whoever isn't dealing sees the turned-up card and can play their first card while the dealer is still choosing for the crib. The dealer sees neither card until they have chosen.
- Whoever finishes counting first can start the next hand. The other player carries on counting, then catches up. **See the last count** brings it back until the next one.

## Good to know

This is built for people who trust each other. Anyone with a game's link can open it, and a determined person could use browser developer tools to see the other hand.

## Developing

`npm run dev` serves the game at <http://localhost:5179> with an in-memory stand-in for Firebase. To play as two people on one computer, open `localhost:5179` and `127.0.0.1:5179`.

`npm test` checks the rules. `npm run play-test` has two headless phones play each other in Chrome.

Some files are the same as Rackety's. `npm run shared` compares them if both projects' folders are next to each other, and `js/game.js` holds what differs.

`js/engine.js` is the rules, `js/net.js` the syncing, `js/version.js` and `js/update.js` the version check, `js/app.js` the screens, `js/board.js` the scoreboard, `js/motion.js` the animation, `js/slack.js` the Slack messages. `js/qrcode.js` is qrcode-generator 1.4.4 by Kazuhiko Arase (MIT).
