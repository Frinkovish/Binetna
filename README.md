# BINATNA / بيناتنا

A couples' card game, built as a mobile-first web page. Two players share one phone and play through levels of questions and challenges (currently 7; levels 6–7 are explicit).

Plain HTML, CSS and JavaScript (ES modules). No framework, no build step, no backend.

## Run it

```bash
npm start            # serves the folder at http://localhost:8080
```

Any static web server works (`python3 -m http.server`, nginx, Netlify, GitHub Pages…). Opening `index.html` directly from disk does **not** work, because the browser blocks loading the JSON content files over `file://`.

```bash
npm test             # game-logic tests (node:test, no dependencies)
npm run validate     # checks the content files (run after every content edit)
npm run password -- <new password>   # prints the hash for config.json → access.passwordHash
```

## Project layout

```
index.html              page shell
css/styles.css          all styles (palette from the brief, per-level colours via CSS variables)
js/
  main.js               entry point: loads content, restores the session, starts the UI
  content.js            reads + validates content/*.json (pure, shared with tools/)
  game.js               game rules and session state (no DOM, unit-tested)
  ui.js                 screens, overlays and click handling
  icons.js              inline SVG icons
  feedback.js           synthesised sound effects + vibration
  lock.js               password screen + pure-JS SHA-256 (tested)
  planner.js            builds a guided evening from a duration and a pace (pure, tested)
  dice.js               dice rules: filters, no-repeat rolls, nights (pure, tested)
content/                ← ALL GAME CONTENT (see content/README.md)
  config.json           tuning: languages, special-card frequency, progression rules
  levels.json           the levels: names, descriptions, icons, colours, draw order, warning
  cards/level_N.json    ordinary cards, one file per level
  specials.json         special cards (Pass, Switch, Pause, Joker, Reverse)
  strings.json          every interface text, in each language
  rules.json            the "Rules & consent" screen
  planner.json          guided evening: durations, paces, time estimates
  dice.json             spicy dice: 30 faces, categories, rules
fonts/                  Nunito + Dancing Script (SIL Open Font License)
tools/                  serve.mjs (dev server), validate-content.mjs, hash-password.mjs
tests/                  game.test.mjs
```

## Content is separate from code

The content is not final, so nothing in the code depends on specific card texts, level names or the number of cards:

- **Cards**: add, edit, deactivate (`"is_active": false`) or delete them in `content/cards/*.json`. Level size is simply the number of active cards.
- **Levels**: names, descriptions, icons and colours are in `levels.json`. Adding a level means adding an entry there plus a card file listed in `config.json`. A level can be played at random (default) or in file order (`"order": "sequential"`), and can show a warning (`notice`) on the agreement screen.
- **Structured challenges**: a card can have an optional `title` and `details` (`time`, `roles`, `guidance`, `consent`), shown as lines on the card. Once the challenge has started, only guidance and consent stay visible.
- **Interface texts**: every label is a key in `strings.json`, so wording and translations change without touching the code.
- **Languages**: listed in `config.json`. To add one (for example Derja in Arabic script, with `"rtl": true`), add it there and add that language's key to the texts. Missing translations fall back to the default language.
- **Features**: `config.json` → `features` lists `planner.json` and `dice.json`; remove a line to switch that feature off.
- **Tuning**: special-card frequency, unlock rules and the "both players must agree" rule are all switches in `config.json`.
- **Source**: `content.js` is the only place that knows where content comes from. To serve content from a CMS or API later, change `loadContent()`. Nothing else needs to change.

Saved sessions survive content changes: played-card IDs that no longer exist are dropped, and a removed card that was on the table is replaced.

## Password

`config.json` → `access.passwordHash` holds the SHA-256 of the password (never the password itself). `main.js` shows the password screen (`lock.js`) before the game starts. Once the right password is entered, the hash is remembered in `localStorage` (`binatna.unlock`). Changing the password therefore locks every device again. "Verrouiller le jeu" in the settings forgets it. Remove `access` to turn the screen off.

The hash is computed in plain JS because `crypto.subtle` only exists on https and localhost, and the page is often opened from a phone over http on the local network.

This is a privacy screen, not access control. The site is static, so the JS and the `content/*.json` files can still be fetched directly by anyone who knows the URL. A short password can also be brute-forced from its hash. Real protection needs the server to do the checking (HTTP basic auth, Netlify/Cloudflare Access, etc.).

## Game rules (as implemented)

- Level 1 is open; each next level unlocks once the previous one has been completed.
- **Admin switch**: with `"admin": { "unlockAllToggle": true }` in `config.json`, Réglages shows "Débloquer tous les niveaux". It opens every level and the dice on this device and survives a reset. While it is on, "Toutes les cartes" (in Réglages and under the level list, `#/admin`) lists every card of every level, including inactive ones, with level and type filters. Set it to `false` before release: that hides the switch and ignores any saved value.
- Starting a level (or replaying one) needs both players to tap "d'accord". Resuming a level in progress doesn't.
- Cards are drawn at random from the level's unused cards (or in file order for sequential levels) and never repeat within a run.
  - **Passer** counts the card as played (no penalty).
  - **Changer** puts it back in the deck and draws another. In a sequential level it postpones the card by one.
- The starting player alternates on each card. Questions say who answers first; timed challenges show a countdown that can be paused.
- Special cards can appear between ordinary cards. Frequency, maximum per level and minimum spacing are set in `config.json`, and they don't count toward progress:
  - Pass = free turn
  - Switch = draw again
  - Pause = pause screen
  - Joker = random surprise text
  - Reverse = the other player starts
- At the end of a level: go to the next level, replay this one, or pause. The next level never starts automatically.
- The whole session (level, played cards, turn, language, settings, pause state, start time) is saved in `localStorage` after every action.

### Guided evening (planner)

"Commencer" opens a setup screen: a duration (30 min / 1 h / 1 h 30) and a pace. `planner.js` then builds a list of cards:

- **Pace** (in `planner.json`) sets the levels it climbs through, how the time is shared between them (`weights`), the share of challenges vs questions, and the number of dice rolls.
  - Doux: levels 1–3, more questions.
  - Équilibré: levels 1–5, one dice roll at the end of level 5.
  - Intense: levels 3–7, more challenges, one dice roll at the end of levels 6 and 7.
- **Duration** sets how many cards fit, using a time estimate per card. Questions count 2 min and challenges 3 min; timed challenges count their timer + 1 min; any card can override this with `"estimate"` in minutes.
- **Card choice**:
  - Random levels use cards not seen in earlier evenings first.
  - Sequential levels keep their file order, so level 7 opens with contraception.
  - Each level starts with a question.
- **Consent**: before each new level, both players must agree. "Rester au niveau N" rebuilds the rest of the evening at the current level. Declining the first level cancels the evening.
- **Adapting**:
  - Active play time is tracked; pauses don't count, and gaps over 15 min are ignored.
  - When the couple runs late, upcoming cards of random levels are dropped so the evening still reaches its last level on time.
  - At the end, "Encore 15 minutes" adds cards at the last level reached.
- **Free mode**: free level selection still works as before ("Ou choisir un niveau librement").

### Spicy dice

The dice have their own screen, reachable from the home screen, the levels list, the game header from level 5, and dice items in a guided evening. They open as soon as level 5 is unlocked or reached in an evening (`unlockAtLevel` in `dice.json`), and both players agree once per night.

- **Filters**: "Au hasard" or a category (she gives / he gives / together), plus a maximum difficulty that starts at 1.
- **No repeats**: a face isn't shown again the same night until every face in the current filter has come up.
- **Re-rolls**: each player has one per night (`rerollsPerPlayerPerNight`). A night runs from noon to noon.
- **Softening**: "Juste une minute" softens the face and starts a 60-second timer (`downgradeSeconds`).
