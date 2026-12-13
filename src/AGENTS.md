# AGENTS.md - Frontend Source Code

## Directory Structure

```
src/
├── App.jsx              # Root component with provider hierarchy
├── main.jsx             # React entry point
├── index.css            # Global styles (Tailwind directives)
├── components/          # UI components
├── contexts/            # React Context providers
├── hooks/               # Custom hooks
├── pages/               # Page-level components
├── services/            # API and utility services
├── config/              # Configuration (Amplify)
└── functions/           # AWS Lambda source code
```

## Context Provider Hierarchy

The app wraps contexts in this order (outermost to innermost):

```jsx
<ThemeProvider>         // Dark/light mode
  <AuthProvider>        // Cognito auth state
    <NotificationProvider>  // Toast notifications
      <AppDataProvider>     // Flashcard data + auto-save
        <Router>            // React Router
```

**Important**: `AppDataProvider` depends on `AuthContext` for authentication state.

## Key Contexts

### `AppDataContext.jsx`

- **Purpose**: Manages all flashcard data (folders, decks, cards)
- **Key exports**: `useAppData()` hook
- **State**: `appData`, `isLoading`, `isSaving`, `isOnline`, `hasGuestEdits`
- **Features**:
    - Auto-saves with 10-second debounce
    - Syncs only changed objects (`services/sync.js`); pulls other devices' changes on focus and every 5 min
    - Guest mode is in-memory only — no localStorage persistence
    - `hasGuestEdits` flag tracks whether the guest has modified demo data

### `AuthContext.jsx`

- **Purpose**: Cognito authentication
- **Key exports**: `useAuth()` hook
- **State**: `user`, `authToken`, `isAuthenticated`, `isLoading`
- **Features**:
    - Token auto-refresh every 45 minutes
    - Login, register, confirm, logout, changePassword

### `ThemeContext.jsx`

- **Purpose**: Theme preference — `system` (follows the OS), `light` or `dark`
- **Key exports**: `useTheme()` hook → `{ isDark, preference, setPreference, toggleTheme }`
- **Persists**: `themePreference` in localStorage. An inline script in `index.html` applies it before first paint
- **Styling**: Tailwind's `dark:` variant is bound to the `.dark` class (`@custom-variant` in `index.css`), so the OS setting only matters through `system`

### `NotificationContext.jsx`

- **Purpose**: Toast notifications
- **Key exports**: `useNotification()` hook via `hooks/useNotification.js`
- **Methods**: `showSuccess()`, `showError()`, `showInfo()`, `showConfirmation()`
- **`showConfirmation()`** resolves `true` (confirm), `false` (cancel button) or `null` (dismissed with Escape, the X or the backdrop). Enter confirms

## Component Organization

### Pages (`pages/`)

| Component          | Route      | Purpose                                          |
| ------------------ | ---------- | ------------------------------------------------ |
| `OverviewPage.jsx` | `/*`       | Main app shell, folder/deck browser, review mode |
| `ProfilePage.jsx`  | `/profile` | User stats, settings, change password            |

### Core Components (`components/`)

| Component                   | Purpose                                   |
| --------------------------- | ----------------------------------------- |
| `Header.jsx`                | App header with nav, streak, sync status  |
| `Footer.jsx`                | Links and app info                        |
| `FolderBrowserView.jsx`     | Navigate folders, view decks              |
| `DeckCardsView.jsx`         | View/manage cards in a deck               |
| `CardEditView.jsx`          | Modal for editing a card, with preview    |
| `NewCardModal.jsx`          | Modal for adding basic or cloze cards     |
| `CardPreview.jsx`           | Live Markdown preview of a card's sides   |
| `MarkdownTextarea.jsx`      | Card text field that takes images         |
| `MediaImage.jsx`            | Shows an uploaded card image              |
| `ImportPackModal.jsx`       | Import Pack: check, preview, apply a pack |
| `SortableContainerItem.jsx` | Draggable folder/deck item (uses dnd-kit) |
| `StudyStatistics.jsx`       | Stats display (due/new/learned, mastery)  |
| `AuthView.jsx`              | Login/signup forms                        |
| `DemoBanner.jsx`            | Banner for guest mode                     |

### Review Components (`components/Review/`)

| Component                    | Purpose                                        |
| ---------------------------- | ---------------------------------------------- |
| `CardReviewView.jsx`         | Main review interface, card flip logic         |
| `CardSide.jsx`               | Renders front or back of card                  |
| `CardActionButtons.jsx`      | Star and flag buttons                          |
| `ReviewSummary.jsx`          | Session results, celebration, study-ahead/undo |
| `KeyboardShortcutsModal.jsx` | `?` overlay listing review shortcuts           |
| `ReadAloudButton.jsx`        | Text-to-speech via AWS Polly                   |

### Profile Components (`components/Profile/`)

Most sections take a `stats` prop computed once in `ProfilePage` by `computeStudyStats` (`services/statsCalculations.js`).

| Component             | Purpose                                                        |
| --------------------- | -------------------------------------------------------------- |
| `StudyRecords.jsx`    | Streaks, best day/week, study time, sessions                   |
| `ActivityHeatmap.jsx` | GitHub-style review activity grid                              |
| `DueForecast.jsx`     | Cards coming due over the next 30 days                         |
| `CardMaturity.jsx`    | New / learning / young / mature breakdown                      |
| `RetentionStats.jsx`  | Recall rate by time since last review, and by week             |
| `ProgressChart.jsx`   | Cards created/studied and reviews over time, with range toggle |
| `StudyHabits.jsx`     | Weekday × hour grid and answer time by grade                   |
| `DeckBreakdown.jsx`   | Per-deck reviews, recall, overdue share; most neglected deck   |
| `HardestCards.jsx`    | Cards marked Bad or Missed most often                          |
| `AdditionalStats.jsx` | On-demand totals plus a collapsed "Data health" section        |
| `StatsCard.jsx`       | Shared card, tile, tooltip and toggle building blocks          |
| `chartTheme.js`       | Recharts colors for light/dark and grade colors                |

## Services (`services/`)

### `apiStorage.js`

API client for backend communication:

```javascript
loadFromAPI(authToken, refreshToken); // GET /data
syncToAPI({ since, changes }, authToken, refreshToken); // POST /sync (merge; returns other devices' changes)
loadReviewsFromAPI(authToken, refreshToken); // GET /reviews (the whole review log)
saveReviewsToAPI({ add, remove }, authToken, refreshToken); // POST /reviews (batched)
checkAPIHealth(); // OPTIONS /data
readAloudAPI(text, voiceId, engine, { authToken, refreshToken }); // POST /read-aloud (signed-in only)
```

### `anki/`

Export to Anki (`useExportAnki()` in `hooks/`, buttons on the deck page and
the folder browser). `buildAnkiExport(data, { folderId?, deckId? })` in
`export.js` maps decks, notes, cards and reviews to Anki rows (pure, tested
in `export.test.js`); `writeAnkiPackage()` in `package.js` writes them with
sql.js and zips them with fflate; `index.js` loads sql.js, its WebAssembly
and marked on demand. `cardScript.js` runs inside Anki, not in the app. The
mapping is in docs/Data.md, "Anki export".

Import from Anki (`ImportAnkiModal`, a button at the top of the folder
browser). `readAnkiPackage()` in `read.js` reads either package format into
plain rows; `planAnkiImport(data, col)` in `import.js` works out the new app
data and a summary (pure: the preview and the import both run it, the
import on the latest data); `importFile.js` loads sql.js and fzstd on demand
and prepares the images new or edited notes use. `import.test.js` checks it
against real Anki packages in `fixtures/` (remade with `fixtures/trial.py`;
see docs/Data.md, "Anki import").

### `schedulers/`

Each deck picks a scheduler with `deck.scheduler` (missing or unknown =
Elastic; `"sm2"` is SM-2, picked with Scheduler on the deck page, or for
many decks at once with Change Scheduler on a folder page
(`SwitchSchedulerModal.jsx`, `withDecksScheduler`); a new deck follows the
scheduler its folder's decks agree on (`schedulerForNewDeck`); FSRS is
planned, see docs/Data.md v11). `services/folderTree.js` finds the folders
and decks under a folder. A scheduler is
`{ id, label, description, grades, review(card, ease, { now, active }) }`;
`grades` are its buttons, left to right (`gradesFor(deck)`). As the deck's own
(`active`) it returns `{ interval, whenDue?, kind?, state? }`, `state` being
the fields it sets (its own, e.g. `sm2`, and `steps`; undefined removes
one). Every scheduler reviews every card so its state stays current: the
others return only `state` with their own fields, so only the deck's own
sets the interval, due date and steps. `applyReview()` and `gradeIntervals()`
(the grade buttons' previews) live in `schedulers/index.js`; Elastic is
`schedulers/elastic.js`. `schedulers/sm2.js` is Anki's SM-2 (pure
`nextStates()` on Anki-style states, and `cardState()` for the app's
cards), with day numbering in `schedulers/days.js`. Tests:
`schedulers.test.js`, and `sm2.test.js` against Anki's own answers in
`fixtures/sm2.json` (made by `fixtures/sm2.py`; see docs/Data.md, "SM-2").

### `cardCalculations.js`

Card scheduling state (`getInterval`, `getLastReviewed`, `isReviewed`,
`SCHEDULE_FIELDS`), mastery, burden and card counts.

### `streak.js`

`calculateStreakStats(decks)` → `{ streak, reviewsToday }`, shared by the header and review summary.

### `repairCreatedAt.js`

Utility to add missing `createdAt` timestamps to old data.

## Hooks (`hooks/`)

### `useDeckOperations.js`

Common deck operations:

- Create, rename, delete decks
- Duplicate cards (create reverse cards)
- Move deck to folder

### `useExportPack.js`

`exportPack({ folderId } | { deckId })` downloads a folder or deck as a pack
(`buildPack` + `packFile` in `services/pack.js`; a `.zip` when cards have
images), and reports anything the pack couldn't express.

### `useNotification.js`

Wrapper for NotificationContext.

### `useAuth.js`

Re-export of auth context hook.

## Styling Patterns

### Tailwind CSS v4

- Use CSS variables via `@theme` directive
- Dark mode: use `dark:` variant on all color classes
- Gradients: `bg-linear-to-r from-teal-500 to-cyan-500`

### Common Patterns

```jsx
// Card container
<div className="bg-white dark:bg-slate-800 rounded-2xl shadow-lg p-6">

// Primary button
<button className="px-4 py-2 bg-linear-to-r from-teal-500 to-cyan-500
  hover:from-teal-600 hover:to-cyan-600 text-white rounded-xl">

// Interactive card with hover lift
<div className="transform hover:-translate-y-1 hover:shadow-xl
  transition-all duration-300 cursor-pointer">
```

## State Management Patterns

### Reading Data

```jsx
const { appData } = useAppData();
const deck = appData.decks.find((d) => d.deckId === deckId);
const folders = appData.folders.filter(
	(f) => f.parentFolderId === currentFolderId
);
```

### Updating Data

Always use immutable updates with `setAppData`:

```jsx
const { setAppData } = useAppData();

// Update a card
setAppData((prev) => ({
	...prev,
	decks: prev.decks.map((deck) =>
		deck.deckId === deckId
			? {
					...deck,
					cards: deck.cards.map((card) =>
						card.cardId === cardId ? { ...card, ...updates } : card
					),
				}
			: deck
	),
}));
```

### Card Text and Partners

A card's text lives in its note (`appData.notes`); `card.front`, `card.back`
and `card.partnerCardId` are filled in from the note after every
`setAppData` and are never stored. Change text with `updateCard()` /
`setCardText()` (`services/notes.js`), which edits the note, so a reversed
partner changes too. New cards: `newNoteAndCard()`; a reversed partner:
`reversedCard()`.

Cloze notes (`services/cloze.js`): `addClozeNote(deckId, text, extra)` makes
one card per `{{cN::...}}` number. Editing a cloze card through `updateCard`
passes the note's text as `front` and its extra as `back`, and adds or
deletes cards as numbers appear or disappear. Render any card side with
`<CardText text={card.front} cloze={clozeProps(card, 'front')} />` (Markdown,
code highlighting and Mermaid diagrams; `clozeProps` is null for basic cards);
`card.front`/`card.back` are the unrendered text (search, stats), and
read-aloud speaks `speakableText()` from `services/markdown.js`. Use `canReverse(card)` rather
than checking `partnerCardId`.

Import Cards (`DeckCardsView`) reads a TSV file with `parseCardImport()`
(`services/importCards.js`): each row is `front<TAB>back`, or cloze text (with
`{{cN::...}}`) and an optional extra. Quoted fields can span lines, and
Anki's `#separator:`/`#html:` header lines are understood.

### Adding Reviews

Use `applyReview()` from `services/schedulers`, passing the card's deck (for a
folder review, the card's `sourceDeckId` deck): it appends the review and
updates the card's scheduling state (`whenDue`, `interval`, `reps`, `lapses`,
`lastReviewed`, and each scheduler's own state) together. Code that restores a card's schedule (like
undo) should copy all of `SCHEDULE_FIELDS` (`pickSchedule(card)`). Check
whether a card is new with `isReviewed(card)`, not `card.reviews.length`.

```jsx
const updatedCard = applyReview(card, EASE.EFFORTFUL, {
	deck,
	timestamp: Date.now(),
	reviewDuration: timeSpentMs,
});
```

Auto-save sends the new review to the review log; no other step is needed.

## Navigation

Uses React Router v7 with a single catch-all route for the main app:

```jsx
<Routes>
	<Route path="/*" element={<OverviewPage />} />
	<Route path="/profile" element={<ProfilePage />} />
</Routes>
```

`OverviewPage` handles internal navigation state for:

- Folder browsing
- Deck card view
- Card review mode

## Drag and Drop

Uses `@dnd-kit` for reordering:

- `SortableContainerItem` wraps folder/deck items
- Reordering updates the array order in `appData`

## Keyboard Shortcuts

In review mode (`CardReviewView.jsx`):

- `Space` / `Enter`: Flip card or select "Effortful"
- `1-4` or `← ↓ → ↑`: the grade buttons left to right (positions, not the
  stored `ease` numbers): Bad/Missed/Effortful/Good, or on SM-2 decks
  Missed/Effortful/Good/Easy

## Error Handling

- API errors show toast notifications via `showError()`
- No localStorage fallback — data stays in React state on network failure, retried on next save
- Token expiry triggers automatic refresh, retries request once
