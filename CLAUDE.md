# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Quick Reference

```bash
npm run dev          # Start dev server at localhost:5173
npm run build        # Production build
npm run lint         # Run ESLint
npm run format       # Format all files with Prettier
npm run format:check # Check formatting without writing
npm run preview      # Preview production build
npm test             # Run the unit tests (Vitest)
```

Backend (from `backend/`):

```bash
sam validate --lint  # Validate the SAM template
sam build            # Build both Lambda functions
sam deploy           # Deploy the `flashcards` stack
```

## Tech Stack

- **Frontend**: React 19 + Tailwind CSS v4 + Vite 6
- **Backend**: AWS Lambda (Node.js 24.x) + API Gateway + S3 + Cognito
- **Infrastructure**: AWS SAM (`backend/template.yaml`, stack name `flashcards`)
- **State**: React Context (Theme → Auth → Notification → AppData)
- **Icons**: lucide-react only
- **Charts**: Recharts
- **Drag/Drop**: @dnd-kit

## Architecture

Guest mode is in-memory demo data (resets on reload); authenticated mode uses AWS (Cognito → API Gateway → Lambda → S3). Read aloud is signed-in only.

Key files:

- `src/contexts/AppDataContext.jsx` - Central data state, auto-sync with 10s debounce
- `src/contexts/AuthContext.jsx` - Cognito auth, token refresh every 45 min
- `src/services/schedulers/` - Schedulers (Elastic in use; SM-2 in `sm2.js`, checked against Anki, picked per deck with Scheduler on the deck page, or for many decks at once with Change Scheduler on a folder page (`SwitchSchedulerModal`); new decks follow their folder's; FSRS planned, docs/Data.md v11): `applyReview()` grades a card with its deck's scheduler (`deck.scheduler`, missing = Elastic) and keeps every scheduler's own state on the card up to date
- `src/services/cardCalculations.js` - Card scheduling state, mastery and burden
- `src/services/apiStorage.js` - API client (`/data` GET, `/sync` POST, `/reviews` GET/POST)
- `src/services/sync.js` + `backend/.../merge.mjs` - Saves merge object by object across devices (`updatedAt`, graves, `rev`/`usn`)
- `src/services/reviewLog.js` - Reviews live in a separate monthly review log in S3, put back on cards in memory
- `src/services/notes.js` - Card text lives in notes; reversed partners are two cards of one note. Edit text through the note, not `card.front`
- `src/services/cloze.js` - Cloze deletions (`{{c1::answer::hint}}`); a cloze note makes one card per number
- `src/services/media.js` + `backend/.../media.mjs` - Card images: `![alt](media:{sha256}.{ext})`, one S3 object each, uploaded/downloaded with signed URLs and cached in the browser
- `src/services/anki/` + `useExportAnki.js` + `ImportAnkiModal.jsx` - Export to Anki: a deck, folder or everything as an `.apkg` with scheduling and review history (`export.js` maps, `package.js` writes it with sql.js, `cardScript.js` renders Markdown inside Anki). Import from Anki: progress, edits and new notes back from an `.apkg`/`.colpkg` (`read.js` reads either format, `import.js` plans the changes; tests read real Anki packages in `fixtures/`). See docs/Data.md, "Anki export" and "Anki import"
- `src/services/pack.js` + `ImportPackModal.jsx` - Import Pack: JSON/.zip packs of folders, decks, cards and images; Export Pack (`buildPack`, `useExportPack`) writes a folder/deck back out with id `local` and the app's ids as keys, so re-importing updates in place; the format for agents is `public/agents.md` + `public/flashcards-pack.schema.json` (keep all three in step)
- `src/components/CardText.jsx` - Renders card text as Markdown (highlighting and Mermaid load on demand); `src/services/markdown.js` has the cloze plugin and `speakableText`
- `backend/template.yaml` - SAM template (all backend infrastructure)
- `backend/src/functions/flashcards-api/index.mjs` - Lambda CRUD endpoint
- `backend/src/functions/flashcards-read-aloud/index.mjs` - AWS Polly TTS endpoint (Cognito JWT authorizer at the gateway; `readAloudAPI()` takes `{ authToken, refreshToken }`)

## Code Patterns

### State Updates

Always use `setAppData` with immutable updates - it triggers auto-save:

```jsx
const { appData, setAppData } = useAppData();

setAppData((prev) => ({
	...prev,
	decks: prev.decks.map((d) =>
		d.deckId === deckId ? { ...d, ...updates } : d
	),
}));
```

### Styling

- Tailwind utility classes everywhere, no CSS-in-JS
- Dark mode: always include `dark:` variants
- Primary gradient: `bg-linear-to-r from-teal-500 to-cyan-500`

### IDs

UUIDs via `crypto.randomUUID()`. Timestamps in milliseconds (Unix epoch).

## Documentation

- `docs/Data.md` - JSON schema for folders, decks, cards, reviews
- `docs/Design.md` - Colors, typography, component patterns
- `docs/AWS Architecture.md` - AWS resources, IAM, deployment
- `AGENTS.md` - Full architecture overview
- `src/AGENTS.md` - Frontend component details

## Spaced Repetition Algorithm

Each review stores its grade as a number, `ease` (constants `EASE` in `src/services/grades.js`). Under **Elastic** (`src/services/schedulers/elastic.js`), the default scheduler, it sets the next interval:

- **Bad** (`-1`): Reset to minimum (10 seconds)
- **Missed** (`1`): 0.5x previous interval
- **Effortful** (`2`): 1x previous interval
- **Good** (`3`): 2x previous interval

The numbers mean what they do in Anki's review log (Again 1, Hard 2, Good 3, Easy 4); Bad has no Anki counterpart, and Easy (4) is only valid on reviews imported from Anki (`source: 'anki'`) or made under SM-2 or FSRS (`scheduler`), and Elastic treats it as Good. Buttons depend on the deck's scheduler (`gradesFor`): Elastic has Bad, Missed, Effortful and Good; SM-2 has Anki's four, Missed, Effortful, Good and Easy. Each review also records its `kind` (learn, review or relearn), and `lapses` counts Bad or Missed on a card in review. Labels come from `EASE_LABELS` and can change without migrating data. Data with any other grade (such as an old string `result`, or `4` on a review made here, from before Good was 3) isn't imported, and the API rejects it.

Review priority: Overdue → New (random) → Future (soonest first)
