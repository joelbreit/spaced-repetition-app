# Data

## Storage

Each user's data is split in two in S3:

- `users/{sub}/data.json`: folders, decks and cards (below), **without** reviews.
- `users/{sub}/reviews/YYYY-MM.json`: the review log, one object per UTC month of
  the review's timestamp: `{ "reviews": [ ... ] }`, sorted by timestamp. Each
  review carries its `cardId`. Saving a grade rewrites one small month file, not
  the whole dataset.

In memory the app puts each card's reviews back on it as `card.reviews`, so
stats and history code read them as before (`src/services/reviewLog.js`).
Auto-save sends reviews that aren't in the log yet (and removes undone ones or
ones whose card was deleted) **before** saving `data.json`, so a `data.json`
without reviews never reaches S3 ahead of them.

Scheduling never needs the review log: each card stores its scheduling state
(`interval`, `reps`, `lapses`, `lastReviewed`). New cards may have none of
these. If a card's `reps` doesn't match its reviews when loading, the state is
worked out again from the reviews (`deriveSchedulingState()` in
`src/services/cardCalculations.js`).

Data saved before the review log existed has reviews nested in each card in
`data.json`. Loading still reads them, and the next auto-save moves them into
the log.

### Images

Card images are separate objects, `users/{sub}/media/{sha256}.{ext}` (`jpg`,
`png`, `gif`, `webp` or `svg`, up to 5 MB), named after their bytes, so an
image is stored once however many cards use it and never changes. Card text
refers to one as `![alt](media:{sha256}.{ext})`; nothing else in `data.json`
knows about images, so sync is unchanged.

The browser uploads and downloads them straight from S3 with short-lived
signed URLs (`POST /media`, `POST /media/urls`) and keeps the bytes in Cache
Storage, so each image downloads once per device (`src/services/media.js`).
Before upload, JPEGs are re-encoded (dropping EXIF data such as location),
JPEG/PNG/WebP images are scaled to at most 2000 px on their longer side, and
SVGs are cleaned with DOMPurify; images are only ever shown with `<img>`.
An upload that fails is retried next time the app is signed in. Images of
deleted cards stay in S3 for now (no cleanup yet).

### Notes and cards

A card's text lives in a **note** (`notes` in `data.json`); the card holds
scheduling and points at its note with `noteId`. A card's `template` says
which side of the note it shows first: `forward` (the default, not stored)
shows the note's front, `reverse` its back. A reversed partner card is a
second card of the same note, so partners always mirror each other and can
sit in different decks. Deleting one keeps the note for the other; a note
with no cards left is dropped.

In memory each card also has `front`, `back` and `partnerCardId`, filled in
from its note by `resolveNotes()` (`src/services/notes.js`) after every
update. They aren't stored. To change a card's text, change its note
(`setCardText()`), never `card.front`/`card.back`: those are overwritten from
the note.

**Cloze notes** (`type: "cloze"`) hold `text` with deletions in Anki's syntax,
`{{c1::answer}}` or `{{c1::answer::hint}}`, and an optional `extra` shown on
the back. They make one `cloze` card per cloze number; the card's `ord` is its
number. On card N every `cN` deletion is a blank (`[...]` or `[hint]`) on the
front and highlighted on the back; other numbers show as plain text
(`src/services/cloze.js`). Editing the text keeps one card per number
(`setClozeText()`): a new number gets a card, and a card whose number is gone
is deleted with its review history (the editor warns first). Cloze cards of
one note are siblings, not partners: they have no `partnerCardId`, can't be
reversed, and the review order spreads them apart like partners. In memory a
cloze card also has `clozeText` and `clozeExtra` for rendering.

**Card text is Markdown**: a note's `front`, `back`, `text` and `extra` are
stored as written and rendered by `src/components/CardText.jsx`: GitHub
flavored Markdown (tables, task lists, strikethrough), with single line breaks
kept, code highlighted in fenced blocks that name a language, and
` ```mermaid ` blocks drawn as diagrams. Raw HTML isn't rendered. Cloze
deletions work anywhere in the text, code blocks included. Read aloud speaks
the text without Markdown syntax, code blocks or diagrams
(`speakableText()` in `src/services/markdown.js`).

Cards saved before notes existed have `front`, `back` and `partnerCardId` on
the card. Loading gives each one a note (ID `note-<cardId>`); a pair whose
`partnerCardId`s point at each other and whose text mirrors shares one, with
the older card as `forward`. The next auto-save stores them that way.

### Saving and sync

The app saves by syncing (`POST /sync`), not by overwriting `data.json`, so
two devices (or tabs) editing at once are merged object by object:

- **Objects:** folders, decks (without their cards), cards and notes. Each
  change is sent on its own, stamped `updatedAt` (when it was saved). The
  server keeps the newer version of each object.
- **Deletions** leave a grave `{ type, id, at }` in `data.json`. A deletion
  beats an edit saved before it; an edit saved after it brings the object
  back. Graves are kept indefinitely.
- **Order** of decks and folders syncs as one value with its own time.
- **Pulling:** the server counts syncs in `rev` and stamps each object it
  stores with `usn` (the `rev` it was stored at). A sync sends the `rev` it
  last saw and gets back everything stored since, plus the server's version
  of anything of its own that lost. Apps sync after edits (at most every
  10 s), when the tab comes back into view, and every 5 minutes.
- **Atomic:** the server's merge reads `data.json`, merges, and writes it back
  only if it hasn't changed since (S3 conditional write), retrying otherwise.

The merge is `backend/src/functions/flashcards-api/merge.mjs`; the client side
(what changed, applying another device's changes) is `src/services/sync.js`.
An object edited locally while a sync is in flight keeps the local edit; the
next sync sends it. Reviews another device added show up in history and stats
after a reload (scheduling is up to date right away). Card order within a
deck isn't synced: a card that moves or comes back is added at the end.

## JSON Structure

`data.json`:

```json
{
	"version": "2",
	// v7 sync bookkeeping, server-side only (the app doesn't load these)
	"rev": 42, // incremented by each sync that changes something
	"graves": [
		{ "type": "card", "id": "unique-id", "at": 1234567890, "usn": 41 }
	],
	"orderAt": 1234567890, // when deck/folder order last changed
	"orderUsn": 40,
	// Every folder, deck, card and note also has (v7):
	//   "updatedAt": when a device saved its last change
	//   "usn": the rev at which the server stored it
	// Notes added in v5
	"notes": [
		{
			"noteId": "unique-id",
			"front": "Front text",
			"back": "Back text",
			"importKey": "pack-id/key", // optional, as for folders: a pack card's key is on its note
			"createdAt": 1234567890 // may be missing
		},
		{
			"noteId": "unique-id",
			"type": "cloze", // v6; missing = basic front/back note
			"text": "The {{c1::mitochondria}} is the {{c2::powerhouse::energy}} of the cell",
			"extra": "Optional, shown on the back",
			"createdAt": 1234567890
		}
	],
	// Folders added in v2
	"folders": [
		{
			"folderId": "unique-id",
			"folderName": "Folder Name",
			"folderDescription": "Optional description",
			"folderColor": "blue", // optional key from src/config/containerColors.js, defaults to "teal"
			"folderSymbol": "folder", // lucide icon key from src/config/containerIcons.js
			"parentFolderId": null, // null or missing = root level, otherwise references another folderId
			"importKey": "pack-id/key", // optional: made by Import Pack (src/services/pack.js), so re-importing the pack updates it. Packs exported from the app (id "local") use the folderId/deckId/noteId itself as the key instead
			"createdAt": 1234567890,
			"updatedAt": 1234567890 // v7: set by sync
		}
	],
	"decks": [
		{
			"deckId": "unique-id",
			"deckName": "Deck Name",
			"deckSymbol": "book-open", // optional lucide icon key from src/config/containerIcons.js; unknown values (e.g. legacy emoji) render the default
			"deckColor": "violet", // optional key from src/config/containerColors.js, defaults to "teal"
			"parentFolderId": null, // v2, null or missing = root level, otherwise references another folderId
			"importKey": "pack-id/key", // optional, as for folders
			"isArchived": false, // optional, defaults to false. Archived decks are excluded from folder stats and Study All, but still viewable and studyable directly
			"createdAt": 1234567890, // added later, may be missing
			"updatedAt": 1234567890, // v7: set by sync
			"cards": [
				{
					"cardId": "unique-id",
					"noteId": "unique-id", // v5: the note holding this card's text
					"template": "reverse", // v5: "forward" (default, omitted) or "reverse"; v6: "cloze"
					"ord": 2, // v6, cloze cards only: the cloze number this card hides
					"whenDue": 1234567890,
					// v4 scheduling state, missing on new cards
					"interval": 1234567890, // ms, set by the last review, or halved by a catch-up since (v8)
					"reps": 3, // times reviewed
					"lapses": 1, // times graded Bad or Missed (Anki's Again) in review: see v11
					"lastReviewed": 1234567890, // timestamp of the last review
					"isFlagged": false,
					"isStarred": false,
					"createdAt": 1234567890 // added later, may be missing
					// Before v8 a catch-up stored "reschedule": { at, interval,
					// previousWhenDue, previousReschedule? } here; loading turns it into
					// reschedule entries in the review log
				}
			]
		}
	]
}
```

`reviews/YYYY-MM.json`:

```json
{
	"reviews": [
		{
			"cardId": "unique-id",
			"reviewId": "unique-id", // unique within its card
			"timestamp": 1234567890,
			"reviewDuration": 1234567890, // v3: ms spent reviewing the card, may be missing
			"interval": 1234567890, // added later, may be missing
			"ease": -1 | 1 | 2 | 3 // the grade: Bad, Missed, Effortful, Good (src/services/grades.js)
			// v11: "kind", "scheduler", "source", and ease 4 (Easy): see v11
		},
		{
			// v8: a catch-up (src/services/catchUp.js) rescheduled the card as if
			// graded Missed, without a review. In memory these are on
			// `card.reschedules`, not `card.reviews`, so review stats skip them.
			"cardId": "unique-id",
			"reviewId": "reschedule-1234567890", // from the catch-up's time
			"type": "reschedule", // missing on reviews
			"timestamp": 1234567890, // when the catch-up ran
			"interval": 1234567890, // the halved interval, also stored on the card
			"lastInterval": 1234567890, // the card's interval before, for undo (null if it had none)
			"previousWhenDue": 1234567890 // for undo
		}
	]
}
```

A card's newest reschedule entry is active until its next review
(`getActiveReschedule()`). Undoing a catch-up puts back each active entry's
`previousWhenDue` and `lastInterval` and removes the entry, so the log keeps
only catch-ups that stand.

## v11 (three schedulers) — planned

Each deck picks its scheduler: **Elastic** (today's algorithm), **SM-2**
(Anki's default) or **FSRS**. A deck can switch without losing anything, and
the app can export to Anki and import progress back.

- [x] Scheduler interface (`src/services/schedulers/`): Elastic moved behind
      it; `applyReview()` runs every scheduler on every review and takes the
      interval from the deck's. Reviews by a scheduler other than Elastic
      record it in `scheduler`
- [x] `deck.scheduler`: `"elastic"` (default, and not stored) | `"sm2"` |
      `"fsrs"` (not yet), picked with Scheduler on the deck page
      (`setDeckScheduler`), or for many decks at once with Change Scheduler
      on a folder page or the top level (`SwitchSchedulerModal`,
      `setDecksScheduler`). A new deck starts with the scheduler every
      unarchived deck in its folder (at any depth) uses, if they agree; a
      folder with no decks asks the one above, and the top level counts every
      deck. Otherwise Elastic (`schedulerForNewDeck`). Nothing is stored on
      folders
- [x] SM-2 itself (`schedulers/sm2.js`, see "SM-2" below), checked against
      Anki, for decks with `scheduler: "sm2"`
- [x] Anki export (`src/services/anki/`, see "Anki export" below): a deck, a
      folder or everything as an `.apkg` with scheduling and review history
- [x] Anki import (`src/services/anki/`, see "Anki import" below): reviews,
      due dates, edits, flags and new notes from an `.apkg` or `.colpkg`
- [ ] Presets, Anki's "deck options": a new synced flat object type
      (`presets`, one more `upsertFlat` in `merge.mjs`). Decks point at one
      with `presetId` (missing = the default preset); Elastic ignores it.
      Decks share presets so FSRS parameters trained on all reviews aren't
      copied onto every deck, and they map one to one onto Anki's deck options
- [ ] Synced user `settings`, merged as one value like deck/folder order:
      `dayStartHour` (Anki's "next day starts at"), used for SM-2/FSRS due
      dates
- [ ] Each algorithm's own state on every card (`sm2`, `fsrs`), updated on
      **every** review whichever algorithm is in charge, so a switch only
      changes whose due date counts. Done for `sm2`: under another
      scheduler its ease follows the grades a card gets in review, and a
      card gets it (seeded) on its first review since
- [x] `steps` on cards in (re)learning steps (SM-2 and FSRS share them, as in
      Anki). Relearning steps also keep `days`, the interval the card goes
      back to review with (Anki's `ivl` during relearning). Set by the deck's
      scheduler only; Elastic, which has no steps, removes them
- [x] `lapses` counts Bad and Missed (both Anki's Again) on a card in
      review, as Anki counts lapses, not every Bad. Counts stored before stay
      as they are until the card's state is worked out again
- [x] Reviews record `kind` (`reviewKind()` in `cardCalculations.js`: learn
      until the card's interval reaches a day, then review, and relearn
      when it's back under a day), and `scheduler` when it isn't Elastic.
      Reviews imported from Anki also have `source: "anki"` and `reviewId`
      `anki-<revlog id>`
- [x] `ease` 4 (Easy) is accepted on reviews from Anki or made under SM-2 or
      FSRS (`scheduler`); no button for it yet. A 4 on a review made here
      with no `scheduler` is still Good from before v10, and is turned away
- [x] Optional `note.ankiGuid` (notes first made in Anki), `note.tags` and
      `card.suspended`, so an Anki round trip doesn't drop them (stored and
      exported again; suspended cards aren't skipped in reviews here yet)
- [ ] Maybe later: bring a card graded into a learning step back within the
      same session once it's due (as Anki does), instead of in the next one.
      Sessions are a fixed list today (`OverviewPage.jsx`), so Elastic's
      10-second Bad cards don't come back either; it matters more for
      SM-2's 1- and 10-minute steps

```json
{
	"settings": { "dayStartHour": 4, "updatedAt": 1234567890 },
	"presets": [
		{
			"presetId": "unique-id",
			"name": "Default",
			"newPerDay": 20, // null = no limit (Elastic's behavior today)
			"learnSteps": [60000, 600000], // ms (Anki: 1m 10m); SM-2 and FSRS only
			"relearnSteps": [600000],
			"sm2": {
				"startingEase": 2.5,
				"graduatingInterval": 1, // days
				"easyInterval": 4, // days
				"hardMultiplier": 1.2,
				"easyBonus": 1.3,
				"intervalModifier": 1.0,
				"lapseMultiplier": 0, // Anki's "new interval" after Again
				"maxInterval": 36500 // days
			},
			"fsrs": {
				"desiredRetention": 0.9,
				"params": null // null = FSRS defaults, or the 21 weights (e.g. from Anki's optimizer)
			},
			"updatedAt": 1234567890
		}
	],
	"decks": [
		{
			"scheduler": "fsrs",
			"presetId": "unique-id",
			"cards": [
				{
					// Shared by all three: where the card is now. Never rebuilt
					// from history; every algorithm continues from these
					"whenDue": 1234567890,
					"interval": 691200000, // ms; whole days for SM-2/FSRS once graduated
					"lastReviewed": 1234567890,
					"reps": 4,
					"lapses": 1, // Bad + Missed
					// In (re)learning steps; missing once graduated
					"steps": { "at": 0, "relearning": true, "days": 1 },
					// Each algorithm's memory of the card
					"sm2": { "factor": 2.5 },
					"fsrs": {
						"s": 8.0, // stability, days
						"d": 5.3, // difficulty, 1–10
						"seeded": true // estimated, not yet learned from reviews
					},
					"suspended": false
				}
			]
		}
	],
	"notes": [
		{
			"noteId": "unique-id", // exported to Anki as the note's guid
			"ankiGuid": "f|Xk3#q9Lp", // only for notes first made in Anki
			"tags": ["biology"]
		}
	]
}
```

Review log entry:

```json
{
	"cardId": "unique-id",
	"reviewId": "unique-id", // "anki-<revlog id>" when imported from Anki
	"timestamp": 1234567890,
	"ease": -1 | 1 | 2 | 3 | 4, // 4 = Easy: from Anki, SM-2 or FSRS only
	"interval": 691200000,
	"reviewDuration": 8000,
	"scheduler": "fsrs", // which algorithm set the interval (missing = elastic)
	"kind": "review", // "learn" | "review" | "relearn": Anki's revlog type
	"source": "anki" // optional: reviewed in Anki, then imported
}
```

**Seeding.** A card without `sm2` or `fsrs` gets them the first time they're
needed, with no history replay. `factor` is the preset's starting ease
adjusted by counting past review-phase grades (−0.20 per Again, −0.15 per
Hard, +0.15 per Easy, floor 1.3): grades alone, so the count is exact. `s` is
estimated from `interval`, and `d` from `factor` (as Anki does for cards
without a full revlog), marked `seeded`. An Anki import takes Anki's own
`factor` and FSRS memory state instead. Seeded values are refined by later
reviews; replaying history is only worth adding if new FSRS parameters come
back from Anki's optimizer.

### SM-2

`src/services/schedulers/sm2.js` is Anki's SM-2 (Anki 26.11 with FSRS off,
from `rslib/src/scheduler/states`), including its 32-bit float rounding:

- **Phases:** new; learning (`steps: { at }`); review (no `steps`, whole-day
  interval, due at the day's start); relearning (`steps: { at, relearning:
true, days }`). The ease is `sm2.factor`.
- **Grades:** Bad and Missed are Again, Effortful Hard, Good Good, Easy Easy.
  An SM-2 deck's buttons are Anki's four, Missed, Effortful, Good and Easy
  (keys 1–4 or ← ↓ → ↑ by position): Bad, the same as Missed here, isn't
  one. Each scheduler names its buttons (`grades`, `gradesFor(deck)`).
- **In a session,** a card graded into a step isn't shown again (as with
  Elastic's short intervals): it's due in the next session.
- **Steps:** Again goes back to the first step; Hard repeats the step (on
  the first, halfway to the second); Good moves on, or graduates to the
  graduating interval (relearning: back to `days`); Easy graduates to the
  easy interval (relearning: `days` + 1).
- **Review:** Hard is the interval × 1.2; Good (interval + half the days
  late) × ease; Easy (interval + days late) × ease × easy bonus; each at
  least a day more than the one before, all × the interval modifier, at
  most the maximum interval. Reviewed early (the app allows it; Anki only
  in filtered decks): by the days that passed instead, not below the old
  interval (half of it for Hard), with half the easy bonus. Again: ease
  −0.20, the interval × the lapse multiplier (at least the minimum lapse
  interval), then relearning steps. Hard −0.15, Easy +0.15, never below 1.3.
- **Days** (`schedulers/days.js`): numbered by local date, starting at 4am
  (Anki's "next day starts at"). A review card is due at the start of its
  day; a step at its exact time, unless it reaches past the next day's
  start, when it's whole days too. Lateness is counted in these days, from
  `whenDue`.
- **Fuzz,** as Anki's: review intervals of 2.5 days or more move by up to a
  day plus 15% of their days from 2.5 to 7, 10% from 7 to 20 and 5% beyond,
  and steps by up to a quarter (at most 5 minutes). The amount is fixed by
  the card's id and review count, so a button's preview is what it gives.
- **Cards that weren't under SM-2** (no `steps`): a day or more is a review
  card, due on its `whenDue` day; under a day, it's at the step its
  interval has reached, relearning if it ever had a day or more. Ease is
  seeded as above.
- **Switching** a deck's scheduler keeps everything: Elastic reads only the
  shared `interval` and `lastReviewed`, and takes a card out of its steps;
  SM-2 places a card by them as above, with the ease it kept meanwhile.
  `schedulers.test.js` switches a card Elastic → SM-2 → Elastic → SM-2.
- **Anki round trip:** export and import carry `steps` and `sm2.factor`
  (see "Anki export" and "Anki import"), so a card in a step stays on it.
- **Not done:** leeches (Anki's leech threshold) and per-deck options
  (Anki's defaults are `SM2_DEFAULTS`, until presets; the Anki round trip
  assumes Anki's default steps too).

`sm2.test.js` compares the next states of 211 cards with Anki's:
`fixtures/sm2.py` sets up new, learning, review (on time, late, and early in
a filtered deck) and relearning cards, under Anki's default options and
unusual ones, and writes what Anki gives each button to `fixtures/sm2.json`
(run with `ANKI_TEST_MODE=1` so Anki leaves out fuzz).

**Not stored:**

- One interval per algorithm: `interval` is shared.
- S/D on each review: they can be rebuilt by replay if ever needed.
- Anki card ids: cards are matched by (note guid, ord) on import.
  Forward is ord 0, reverse ord 1, cloze cN is ord N−1.

**Anki can't mix algorithms.** FSRS is on or off for a whole Anki collection,
and Elastic has no Anki counterpart, so in Anki every deck runs under one
algorithm. Each deck's `scheduler` stays on the app side and comes back
intact on import.

- Note: no migration. Every new field is optional, and missing ones default
  (Elastic, the default preset) or are seeded as above.

### Anki export

**Export to Anki** (deck page, or the folder browser for a folder or, at the
top, everything) downloads an `.apkg`. In Anki: File → Import, with "Import
any learning progress" on, or the cards arrive as new without their history.

- **Package:** a zip of `collection.anki2` (an SQLite database in the
  schema-11 layout every Anki imports), `media` (`{"0": "name", ...}`) and
  the numbered media files. Written in the browser with sql.js
  (`package.js`); the mapping itself is pure (`export.js`).
- **Decks:** named by folder path, `Folder::Subfolder::Deck` (a `::` inside
  a name becomes `:`, and repeated names get ` (2)`).
- **Note types:** "Flashcards" (Front, Back, Add Reverse) and "Flashcards
  Cloze" (Text, Back Extra), with fixed ids so later exports reuse them.
  Fields hold the Markdown HTML-escaped with `<br>` line breaks; images are
  `<img src="{sha256}.{ext}">` so Anki sees them. The templates render the
  Markdown with `_flashcards-markdown.js` (marked plus `cardScript.js`),
  shipped in the media; Anki keeps `_` files even though no note names them.
  Raw HTML shows as text, as in the app; Mermaid and code highlighting don't
  render in Anki.
- **Identity:** a note's guid is its `noteId` (or `ankiGuid`). Forward is
  ord 0, reverse ord 1 (Add Reverse is "y" only when the reverse card is in
  the export), cloze cN ord N−1. Re-importing the same notes into Anki
  updates them instead of duplicating them.
- **Scheduling:** never reviewed → new, in export order. In SM-2's steps
  (`card.steps`) → the same step in Anki: `left` the steps still to go,
  and for relearning `ivl` = `steps.days`. Otherwise an interval of a day
  or more → a review card due on the Anki day of `whenDue` (days start at
  4am). Shorter → learning (relearning if it ever reached a day), one step
  left, due at `whenDue`. Ease factor: the card's SM-2 ease
  (`sm2.factor`); without one, and on revlog rows, 250%, −20 points per
  Again and −15 per Hard once the card had an interval of a day or more,
  floor 130%; lapses count those Agains. Anki, given such a package, gives
  each button the same next state as `sm2.js` (checked once by importing
  `withSm2()` test data into Anki: a review card, a learning card and a
  relearning card).
- **Review log:** one revlog row per review, id = its timestamp (bumped by
  1 ms on a clash). Bad and Missed → Again (1), Effortful → Hard (2), Good →
  Good (3). Type learn / review / relearn by the interval before the review;
  `ivl` in days, or negative seconds under a day; `time` capped at 60 s.
  Catch-up reschedules are Manual rows (type 4, ease 0). Anki's FSRS can
  compute memory state from these.
- **Flags and stars:** a flagged card gets Anki's red flag; a note with a
  starred card gets the tag `marked`.
- **Left out (with a warning):** cards without their note, basic cards with
  an empty side, cloze cards whose number is gone.

Checking a package with Anki itself: `export.test.js` writes its sample
package to `$ANKI_EXPORT_OUT` when set, and Anki's Python package (`pip
install anki`) can import it into a scratch collection with
`Collection.import_anki_package()`.

### Anki import

**Import from Anki** (the folder browser, at the top) reads an `.apkg` (or a
`.colpkg` backup) exported from Anki with "Include scheduling information"
and "Include media" on, shows what it will change, then applies it.

- **Reading** (`read.js`): both formats Anki writes. Since 2.1.50:
  `collection.anki21b`, zstd-compressed (fzstd), schema 18 (decks and note
  types in tables of their own, deck levels separated by `\x1f`, `media` a
  protobuf list, media files zstd-compressed). With "Support older Anki
  versions": `collection.anki21`/`.anki2`, schema 11, as the export writes.
  Anki's `unicase` collation isn't in sql.js, so the `fields` table can't be
  read: fields are taken by position (first: front or cloze text, second:
  back or Back Extra).
- **Matching:** a note by its guid (`noteId`, or `ankiGuid` for notes first
  made in Anki); a card by ord (forward 0, reverse 1, cloze cN ord N−1). A
  guid that is one of the app's ids but matches no note here was deleted
  here after the export, and isn't brought back.
- **Reviews:** each revlog answer the card doesn't have becomes a review:
  `reviewId` `anki-<revlog id>`, `timestamp` the revlog id, `ease` as is
  (Again 1 is Missed, Hard 2 Effortful, Good 3 Good, Easy 4 Easy), `interval`
  from `ivl`, `reviewDuration` from `time`, `kind` learn / review / relearn /
  filtered, `scheduler` `fsrs` if the card has FSRS memory state, else
  `sm2`, and `source: "anki"`. A review the app exported comes back within a
  second of its own timestamp and is recognised as the same one.
- **Scheduling:** if Anki has a revlog row newer than the card's last review
  or catch-up here, the card takes Anki's state: review cards are due at the
  start (4am, or the package's rollover) of their due day, with `ivl` days as
  the interval; (re)learning cards at their due time, the interval being the
  time from the last review to then, and `steps` Anki's step (`left`
  steps to go; relearning `days` = `ivl`), or none for review and new
  cards. `sm2.factor` is Anki's factor / 1000;
  `fsrs` is Anki's memory state (`{ s, d, seeded: false }`). If that newest
  row is a "Set due date" or reschedule (revlog type 4 or 5), it also becomes
  a catch-up entry (`source: "anki"`), so it undoes like one. Otherwise the
  card keeps its own state and only gains the older reviews. `reps` is
  always the number of reviews, so loading doesn't work the state out again.
- **Flags and suspension:** Anki's (any flag colour is a flag), if the card's
  `mod` there is newer than its `updatedAt` here.
- **Text, tags and stars:** Anki's, if the note's `mod` there is newer than
  its `updatedAt` here; if not, the app's text is kept and the preview says
  so. Fields go back to Markdown (`fromField`): `<br>` and `<div>` are line
  breaks, `<b>`/`<i>`/`<a>`/`<li>` become Markdown, other markup leaves its
  text, entities are decoded. Images the app exported keep their names;
  others are prepared and stored like pasted images. The tag `marked` is
  the star; other tags go to `note.tags`.
- **New notes and cards** (made in Anki, or a reverse card turned on there):
  in the deck where the note's other cards are; for a new note, the deck
  most of its Anki deck's matched cards are in, else the deck whose folder
  path is the Anki deck's name, else a new deck (and folders) of that name.
  Only a note's first two card templates and the cloze numbers in its text
  make cards.
- **Deleted:** only cloze cards whose number was taken out of the text in
  Anki, as editing here does, listed in the preview.

The tests (`import.test.js`) read real Anki packages in `fixtures/`, made by
`fixtures/trial.py` from the export test's package: it grades, edits, adds,
flags, suspends and sets a due date in Anki (FSRS on), then exports in both
formats and writes down what Anki says about each card (`trial.json`).
Tests run in UTC (`vite.config.js`), as the fixtures were made.

## v10 (Good is 3)

- [x] The fourth grade is Good, `ease` 3, as Anki's Good, replacing Easy (4):
      it was the ordinary "knew it" grade, which Anki calls Good. 4 is left
      for Anki's Easy
- Note: stored data was rewritten once by a script
  (`backend/scripts/remap-easy-to-good.mjs`); nothing converts 4 on load.
  Backups with 4 aren't imported, and `POST /reviews` rejects 4

## v9 (numeric grades)

- [x] Reviews store their grade as `ease`: -1 Bad, 1 Missed, 2 Effortful,
      4 Easy (numbered like Anki's review log), replacing the string `result`
- Note: stored data was rewritten once by a script; nothing converts old
  grades on load. Backups with string grades aren't imported, and
  `POST /reviews` rejects reviews without a valid `ease`

## v8 (reschedules in the review log)

- [x] Catch-ups write `type: "reschedule"` entries to the review log and set
      the card's `interval`, replacing the nested `card.reschedule` chain
- Note: existing `card.reschedule` chains are migrated on load (entries first,
  then data.json without the field)

## v7 (sync)

- [x] `POST /sync` merges changes object by object; replaces full saves and PATCH
- [x] `updatedAt`/`usn` on folders, decks, cards and notes; graves for deletions; `rev`
- Note: `POST`/`PATCH /data` remain for app versions from before v7; they don't
  set `usn`, so other devices don't pull their changes. Remove once no old tabs remain.

## v6 (cloze)

- [x] Cloze notes (`type: "cloze"`, `text`, `extra`) with one `cloze` card per number (`ord`)
- Note: no migration; existing notes are basic

## v5 (notes)

- [x] Move card text into notes; cards point at them with `noteId` and `template`
- [x] Reversed partners are two cards of one note (`partnerCardId` is no longer stored)
- Note: existing data is migrated by the app on its first save after loading.

## v4 (review log)

- [x] Move reviews out of `data.json` into monthly review log files
- [x] Store scheduling state (`interval`, `reps`, `lapses`, `lastReviewed`) on each card
- Note: existing data is migrated by the app on its first save after loading.

## v3 (review times)

- [ ] Add `reviewDuration` to the review object

## v2 (folders)

- [x] v2: Folders
    - [x] Add the folders array to the data
    - [x] folders/decks with no parent folder should be in the root level folder
    - Note: There will be no representation of the root level folder in the data, but it will be implied. The root level folder doesn't have a color, symbol, or description; it is simply the implied parent of all folders and decks.
