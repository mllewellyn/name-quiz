# Name Quiz

A static site (no backend) that quizzes you on student names. Student data never leaves the device and is never stored in the code.

## Files

- `index.html`: page structure. Includes a Content-Security-Policy with `connect-src 'none'`, so the page cannot make network requests.
- `styles.css`: layout, responsive for phone and desktop.
- `app.js`: all logic (encryption, roster parsing, quiz, history, settings).

## Deploy to GitHub Pages

1. Create a new GitHub repository. Keep it **private** if you can (GitHub Pages on a private repo needs a paid plan; otherwise, public is fine because the repo contains no student data).
2. Push these three files to the repository root.
3. Settings → Pages → Source: "Deploy from a branch", branch `main`, folder `/ (root)`.
4. Open the Pages URL on your phone or laptop.

Do not commit any roster export, CSV, or screenshot of the sheet to the repo.

## First use

1. Open the site and click **Create passkey**. Your roster and score history are encrypted on this device with a key held by that passkey. There is no passphrase.
   Or click **Continue without passkey** to use the app with nothing saved: the roster, history and options live in memory only and are lost on reload or lock.
2. Go to **Roster**, copy rows from the attendance sheet (without the header is fine, with the header also works) and paste them into the box. Columns, in order:
   `first name · last name · subteam · student ID (ignored) · pronouns · graduation year`
   Rows with an unknown subteam or a missing or invalid year are skipped and listed so you can fix them in the sheet.
3. On the **Quiz** home screen, choose your options and press **Start session**.

## How the quiz works

Each round shows 2 cards. A round is one of the enabled round types:

- Two real students
- One real and one fake
- Two fakes

Tap each card you think is **fake**, then **Check**. You must catch every fake and leave real cards untapped. Each round is scored per card. Checked answers are saved to history right away.

A **fake** is any card whose details don't match the roster exactly:

- **Invented**: a made-up name that isn't on the roster.
- **Mixed-up**: a real name with one or more details (subteam, pronouns, graduation year) swapped for another student's value.
- **Name fake**: the first or last name is changed. The new name is not on the roster, and the rest of the card is not unique, so the whole card counts as fake.

Fakes are chosen under "Can be faked" on the Quiz home screen. A card's fakes come from one group only: a name fake (first or last name, which makes the whole card fake) or detail fakes (subteam, pronouns, year). A card can have several detail fakes. A name fake changes only one name, so first and last are never both changed on one card.

Name-only is just "Name" with no other fields shown and the entire-card fake on.

## Marking parts

Each fake card has one or more wrong parts (first name, last name, subteam, pronouns, year). Tap each wrong field directly (first name, last name, subteam, pronouns or year). One tap marks that field and flags the card. **Whole card** marks every field shown, for an invented card; it changes to **Clear** once anything is marked. A card is only right when the marked parts exactly match the wrong ones. Partly-wrong cards are counted separately in the round result.

## Options

All quiz options are settings rather than preset modes:

- Rounds per session
- Which of subteam, pronouns and graduation year are shown on each card
- Subteams in the session: all of them, or only the ticked ones ("All" greys out the individual boxes)
- Which round types are allowed
- What can be faked: entire card, first name, last name, subteam, pronouns, graduation year (ticking a detail also shows it)

Invented fakes only use graduation years that are already on the roster, so grades the team doesn't have (such as 7th grade) never show up.

Options are on the Quiz home screen. They contain no student data and are stored unencrypted in the browser (with a passkey) or not at all (guest mode). Changes apply to the next session.

## Privacy and encryption

- Roster and score history are stored in `localStorage` as one AES-256-GCM encrypted blob. The key is derived from the passkey's WebAuthn PRF output (HKDF-SHA256). The passkey's private key never leaves the authenticator, and nothing secret is stored in the browser.
- Nothing is sent over the network. The page's CSP blocks all connections.
- Fake names come from a small built-in list of generic names. They are not drawn from any real data.
- **There is no recovery without the passkey.** If you lose every device that holds the passkey, the roster and history are gone. Re-pasting the roster from the sheet is quick, but score history would be lost. Synced passkeys (iCloud Keychain, Google Password Manager, 1Password) avoid this; a device-bound security key is the riskiest choice.
- Data is per browser and per origin. Using a different phone or browser means a separate, empty vault. Clear it with Clear history / Delete roster, or by clearing the site data in the browser.
- "Save data locally" (the lock button) clears the key from memory. Unlocking again requires the passkey.
- Guest mode (no passkey) writes nothing to `localStorage`. Everything is lost on reload or lock.
- Passkeys are tied to the site's domain, so the GitHub Pages address must stay the same for the passkey to keep working.

## Notes

- Passkeys need a secure context: GitHub Pages (HTTPS) or `localhost`. Opening `index.html` directly from disk (`file://`) will not work. To test locally run `python3 -m http.server 8000` in this folder and open `http://localhost:8000`.
- The passkey must support the **PRF** extension. Recent Chrome, Edge and Safari support it with iCloud Keychain, Google Password Manager, Windows Hello and most passkey managers. The app shows an error if the passkey doesn't support PRF.
