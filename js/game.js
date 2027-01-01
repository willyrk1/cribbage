// What the shared files need to know about this game. The other game has its own version of this file.
export const NAME = 'Cribbage';
export const KEY = 'cribbage'; // starts the names of local storage entries and, in capitals, of the settings in config.js
export const DEV_PORT = 5179;
/** Tell the other player at once when the page is put down, so that Slack is used only when nobody is looking. */
export const TELLS_LEAVING = true;
/** Files that only a background worker loads, so the page can't see for itself that they need updating. */
export const WORKER_FILES = [];
