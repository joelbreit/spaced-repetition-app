# AGENTS.md - Spaced Repetition Flashcards App

## Project Overview

A modern React flashcards application with spaced repetition scheduling, built with:

- **Frontend**: React 19, Tailwind CSS v4, Vite
- **Backend**: AWS Lambda + API Gateway + S3 + Cognito
- **Infrastructure**: AWS SAM (`backend/`, stack name `flashcards`)
- **State**: React Context (AuthContext, AppDataContext, ThemeContext, NotificationContext)

## Quick Start

```bash
npm install
npm run dev     # Start development server at localhost:5173
npm run build   # Production build
```

## Architecture Summary

```
User (Browser)
    │
    ├── Guest Mode → in-memory only (React state, resets on reload)
    │
    └── Authenticated Mode
            │
            ├── AWS Cognito (auth)
            └── API Gateway → Lambda → S3 (data storage)
```

### Key Data Flow

1. **Loading**: `AppDataContext` loads data from API (authenticated) or uses in-memory demo data (guest)
2. **Auto-save**: Changes debounced to 10 seconds, then synced (`POST /sync`): only changed objects are sent and the server merges them with other devices' changes (see `docs/Data.md`)
3. **API failure**: Shows error toast — no localStorage fallback. Data remains in React state for retry.

## Important Files & Directories

| Path                                                    | Purpose                                              |
| ------------------------------------------------------- | ---------------------------------------------------- |
| `src/App.jsx`                                           | Root component, context providers, routing           |
| `src/contexts/AppDataContext.jsx`                       | Central data state, load and sync logic              |
| `src/contexts/AuthContext.jsx`                          | Cognito auth, token refresh, user state              |
| `src/services/apiStorage.js`                            | API client (data, sync, reviews, read-aloud)         |
| `src/services/schedulers/`                              | Schedulers: Elastic; SM-2 written; FSRS planned      |
| `src/services/anki/`                                    | Export to and import from Anki (.apkg)               |
| `src/services/cardCalculations.js`                      | Card scheduling state, mastery and burden            |
| `backend/template.yaml`                                 | SAM template: all backend infrastructure             |
| `backend/src/functions/flashcards-api/index.mjs`        | Lambda: CRUD for flashcard data                      |
| `backend/src/functions/flashcards-read-aloud/index.mjs` | Lambda: AWS Polly text-to-speech                     |
| `docs/Data.md`                                          | Data schema documentation                            |
| `docs/Design.md`                                        | UI/UX design system (colors, components, animations) |

## Data Structure

User data is stored as JSON in S3 at `users/{userId}/data.json`, with reviews in
a separate review log at `users/{userId}/reviews/YYYY-MM.json` (see
`docs/Data.md`). Card text lives in notes; a reversed partner is a second card
of the same note. In memory, reviews are put back on their cards as
`card.reviews`, and each card gets `front`, `back` and `partnerCardId` from its
note (`src/services/notes.js`).
`data.json`:

```json
{
	"folders": [
		{
			"folderId": "uuid",
			"folderName": "Name",
			"parentFolderId": null, // null = root level
			"folderSymbol": "folder", // lucide icon key from src/config/containerIcons.js
			"folderColor": "blue" // key from src/config/containerColors.js
		}
	],
	"notes": [
		{
			"noteId": "uuid",
			"front": "Question",
			"back": "Answer"
		}
	],
	"decks": [
		{
			"deckId": "uuid",
			"deckName": "Deck Name",
			"deckSymbol": "book-open",
			"deckColor": "violet", // key from src/config/containerColors.js
			"parentFolderId": null, // null = root level
			"cards": [
				{
					"cardId": "uuid",
					"noteId": "uuid", // the note holding this card's text
					"template": "reverse", // "forward" (default, omitted) or "reverse"
					"whenDue": 1234567890, // Unix timestamp (ms)
					"interval": 86400000, // scheduling state, missing on new cards
					"reps": 3,
					"lapses": 1,
					"lastReviewed": 1234567890,
					"isFlagged": false,
					"isStarred": false
				}
			]
		}
	]
}
```

## Spaced Repetition Algorithm

Each review stores its grade as a number, `ease` (`src/services/grades.js`). Under **Elastic** (`src/services/schedulers/elastic.js`), the default scheduler, it sets the next due date:

- **Bad** (`-1`): Reset to minimum interval (10 seconds)
- **Missed** (`1`): Halve the previous interval
- **Effortful** (`2`): Keep the same interval
- **Good** (`3`): Double the interval

The numbers mean what they do in Anki's review log (Again 1, Hard 2, Good 3, Easy 4); Bad has no Anki counterpart, and Easy (4) is only valid on reviews imported from Anki (`source: 'anki'`) or made under SM-2 or FSRS (`scheduler`). SM-2 decks show Anki's four buttons (Missed, Effortful, Good, Easy) instead of Bad to Good.

Card priority during review:

1. Overdue cards (most recently due first)
2. New cards (randomized)
3. Future cards (due soonest first)

## Component Patterns

### Context Usage

```jsx
import { useAppData } from './contexts/AppDataContext';
import { useAuth } from './contexts/AuthContext';
import { useNotification } from './hooks/useNotification';

const { appData, setAppData, isLoading } = useAppData();
const { user, isAuthenticated, authToken } = useAuth();
const { showSuccess, showError } = useNotification();
```

### Modifying Data

Always use `setAppData` from AppDataContext - it handles auto-save:

```jsx
setAppData((prev) => ({
	...prev,
	decks: prev.decks.map((d) => (d.deckId === deckId ? updatedDeck : d)),
}));
```

## UI/UX Guidelines

- **Design system**: See `docs/Design.md` for colors, spacing, components
- **Icons**: Use `lucide-react` exclusively
- **Theme**: Teal-cyan gradient primary, full dark mode support
- **Animations**: Subtle transitions (200-300ms), avoid during rapid interactions
- **Mobile-first**: Responsive at sm/md/lg breakpoints

## Environment Variables

Required in `.env.local`:

```
VITE_API_ENDPOINT=https://xxx.execute-api.us-east-1.amazonaws.com/prod
VITE_COGNITO_USER_POOL_ID=us-east-1_xxx
VITE_COGNITO_CLIENT_ID=xxx
VITE_COGNITO_REGION=us-east-1
```

The same four variables are set as **Amplify app environment variables** for the
deployed site. `cd backend && sam deploy` prints the current values as stack
outputs.

## AWS Resources

Defined in `backend/template.yaml` (CloudFormation stack `flashcards`). See
`backend/README.md` for deploy mechanics and `docs/AWS Architecture.md` for
full details:

- **S3 Bucket**: `spaced-rep-flashcards-data` (versioning enabled) — _imported_
- **Cognito**: `flashcards-users` pool with email-based auth — _imported_
- **Lambda**: data function (S3 CRUD) + read-aloud function (Polly), Node.js 24.x
- **API Gateway**: HTTP API with `/data`, `/sync`, `/reviews` and `/read-aloud`
  endpoints. `/read-aloud` is behind a gateway Cognito JWT authorizer; the data
  routes verify the JWT in the handler

The bucket and user pool were created before CloudFormation and are managed via
resource import. Their physical IDs are load-bearing — S3 keys are
`users/{cognito sub}/data.json` — so replacing the pool would orphan all user
data. Read `backend/README.md` before touching them.

## Common Tasks

### Adding a New Feature

1. Update data structure in `docs/Data.md` if needed
2. Update `AppDataContext` if state changes are required
3. Create/modify components in `src/components/`
4. Follow existing patterns for styling (Tailwind, dark mode variants)

### Modifying the API

1. Update Lambda code in `backend/src/functions/flashcards-api/index.mjs`
2. If routes change, update `backend/template.yaml`
3. Deploy with `cd backend && sam build && sam deploy`
4. Update `src/services/apiStorage.js` client if endpoints change

The legacy `scripts/*.sh` deploy scripts are superseded by SAM and should not be
used — see `backend/README.md`.

### Creating Flashcard Content (Packs)

To make folders, decks and cards for the user, write a **pack**: one JSON file
in the format described in `public/agents.md` (served at
https://flashcards.joelbreit.com/agents.md, with the JSON Schema
`public/flashcards-pack.schema.json`). The user imports it with **Import
Pack** on the home page. Don't edit S3 data directly. To change content the
user already has, ask them to **Export Pack** the folder or deck (button on
each folder/deck, and in a deck's header), edit that pack keeping its
`"id": "local"` and keys, and give it back to import.

Changing the pack format means changing `src/services/pack.js` (reading,
checking, applying, and writing with `buildPack`/`packFile`), `public/agents.md` and the schema together; keep
`version: 1` packs importable.

### Adding New Card/Deck Properties

1. Add to data schema in `docs/Data.md`
2. Handle missing values gracefully (properties may not exist on old data)
3. Update relevant components to use the new property

## Testing Considerations

- Guest mode is ephemeral — demo data resets on page reload (no localStorage)
- Guests who edit data and sign up see an export checkbox to download their work
- Read aloud is signed-in only (the endpoint needs a Cognito token): guests see a
  disabled Listen button, and auto-read, prefetch and voice preview are skipped
- Authenticated users can import JSON from the Profile page to merge decks/folders
- Auth token expires after 1 hour; refresh happens every 45 minutes
- Saves merge per object (last save wins per folder/deck/card/note); card order within a deck isn't synced
- New authenticated users start with empty state (no sample decks)

## Known Issues & TODOs

See `docs/Tasks.md` for the full list. Key issues:

- Firefox: Back of cards shows dimly when flipped
- Orphaned folders/decks should show an error
- Missing `createdAt` values on some old data
