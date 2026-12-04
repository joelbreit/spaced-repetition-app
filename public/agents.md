# Writing flashcard packs (instructions for AI agents)

You can create flashcards for this app (https://flashcards.joelbreit.com) by
writing a **pack**: one JSON document with folders, decks and cards. The user
imports it with **Import Pack** on the home page (file, drag-in, or paste).
JSON Schema: https://flashcards.joelbreit.com/flashcards-pack.schema.json

## Output

- Give the pack as a single JSON code block, or as a `pack.json` file.
- Images: put SVGs in `assets` as text. Raster images (PNG, JPEG, GIF, WebP)
  go in `assets` as base64 `data:` URIs, or in a `.zip` next to `pack.json`.

## Shape

```json
{
	"format": "flashcards-pack",
	"version": 1,
	"id": "cell-biology",
	"folders": [
		{
			"key": "bio",
			"name": "Cell Biology",
			"description": "Optional",
			"color": "green",
			"symbol": "microscope",
			"folders": [],
			"decks": [
				{
					"key": "organelles",
					"name": "Organelles",
					"color": "green",
					"symbol": "dna",
					"cards": [
						{
							"key": "mito",
							"front": "**mitochondrion**",
							"back": "organelle that makes most of a cell's ATP by aerobic respiration",
							"reverse": true
						},
						{
							"key": "secretory-path",
							"cloze": "Secreted proteins: {{c1::rough ER}} → {{c2::Golgi apparatus}} → {{c3::vesicles}} → cell membrane",
							"extra": "Ribosomes on the rough ER make them; the Golgi modifies and sorts them."
						},
						{
							"key": "cell-diagram",
							"front": "Name the labelled part\n\n![cell](asset:cell.svg)",
							"back": "Golgi apparatus"
						}
					]
				}
			]
		}
	],
	"decks": [],
	"assets": {
		"cell.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 200 120\">...</svg>"
	}
}
```

- `format` and `version` are required as shown.
- Top level: `folders` and/or `decks` (and `delete`, see below). Folders can nest (`folders` inside a
  folder). Top-level items go into the folder the user imports from.
- A card is **basic** (`front` + `back`, optional `reverse: true` to also add
  the back→front card) or **cloze** (`cloze` + optional `extra`, shown on the
  back). Never both.

## Card text

Fields are Markdown (GitHub flavored): `**bold**`, `*italic*`, lists, tables,
`inline code`, fenced code blocks with a language (` ```python `) for
highlighting, and ` ```mermaid ` blocks for diagrams. Single line breaks are
kept. Raw HTML is not rendered. In JSON, write line breaks as `\n`.

**Cloze**: `{{c1::answer}}` or `{{c1::answer::hint}}`. Each number makes one
card hiding every deletion with that number; reuse a number to hide several
things together. Deletions work inside Markdown and code blocks.

**Images**: `![alt text](asset:NAME)`, where `NAME` is a key in `assets` (or a
path in the zip). Alt text is read aloud, so describe the image. Images show
at most ~40% of the screen high.

- SVG: include `xmlns`, a `viewBox`, and explicit fills/strokes. Scripts
  and event handlers are removed, and external images or fonts don't load, so
  keep it self-contained and use a generic font (`font-family="sans-serif"`). Prefer a ` ```mermaid ` block
  for flowcharts, sequences and similar diagrams.
- Up to 5 MB each; large photos are scaled to 2000 px.

## Updating a pack later

Give the pack an `id` and every folder, deck and card a `key` (unique within
the pack for its kind; short, stable, e.g. `"mito"`). Importing a pack with
the same `id` again then **updates** those items in place (keeping review
history) and adds new ones. An item left out of the pack stays as it is.
Without `id`/`key`, every import adds new copies. A card can't change between
basic and cloze; give it a new key instead.

**Deleting cards**: list their keys in `delete.cards` (the pack needs its
`id`). Deleting erases the card's review history, so only delete when the
user asks, or for a clear duplicate or mistake; to improve a card, edit it in
place instead. A deleted key must not also be a card in the pack. Deleting a
cloze card's key deletes all its numbers; a basic card's key deletes it and
its reversed card. The user sees the cards to be deleted before importing.

```json
{
	"format": "flashcards-pack",
	"version": 1,
	"id": "cell-biology",
	"delete": { "cards": ["secretory-path"] }
}
```

Other deletes: `"reverse": false` on a card deletes its reversed card
(leaving `reverse` out keeps it), and removing a cloze number from a card's
text deletes that number's card. Folders and decks are never deleted by an
import; tell the user to delete them in the app.

## Editing an exported pack

The user can export a folder or deck from the app (**Export Pack**, a
`.pack.json`, or a `.pack.zip` with `pack.json` and its images) and give it
to you to improve. Such a pack has `"id": "local"` and the app's own ids as
keys. To edit it:

- Keep `"id": "local"` and every existing `key` exactly as they are; change
  the text of an item in place. Never reuse a key for a different item.
- New folders, decks and cards get new short keys (or none).
- Keep the `asset:` image links you don't change; return the pack with the
  same images (in the zip, or in `assets`).
- To delete a card, take it out of its deck and put its key in
  `delete.cards` (see above); an item simply left out stays as it is. To
  remove a folder or deck, tell the user to delete it in the app.
- An exported pack has no review progress; importing it keeps the progress
  the user already has.

`local` is reserved for exported packs: don't use it as the `id` of a pack
you write yourself.

## Look

`color`: teal (default), blue, indigo, violet, pink, red, orange, amber,
green, slate.

`symbol` (icon names): book-open, folder, library, notebook, notebook-pen,
bookmark, graduation-cap, school, lightbulb, star, trophy, rocket, cloud,
cloud-cog, server, server-cog, network, container, boxes, workflow,
shield-check, key, globe, code, code-xml, braces, terminal, cpu, binary,
git-branch, bug, laptop, database, database-zap, table, sheet, spreadsheet,
brain, brain-circuit, waypoints, bot, sparkles, languages, book-a,
spell-check, whole-word, type, messages, quote, text-quote, scan-text,
audio-lines, chart-column, chart-line, chart-scatter, chart-spline, chart-pie,
trending-up, sigma, function, variable, pi, radical, percent, calculator,
pill, tablets, syringe, stethoscope, heart-pulse, activity, hospital,
microscope, dna, test-tube, test-tubes, flask, atom, orbit, telescope, magnet,
zap, leaf, landmark, scale, briefcase, heart, music, palette, feather, camera,
utensils, dumbbell, gamepad, plane, map, paw.

Unknown colors or symbols fall back to the default, with a warning.

## Good cards

Each card is reviewed many times, so aim for cards that take real effort to
recall and carry no wasted words.

- **Term → definition by default**: the term on the front, its definition on
  the back, and `reverse: true`. Each side should be specific enough to point
  to the other without giving it away. Questions, lists and statistics stay
  one-way.
- **Define, don't describe**: say what the thing is (a broader category plus
  what sets it apart), not one of its traits. For something with several key
  parts, use a list card: "What are the 3 parts of X?"
- **Don't repeat the term on the other side**, even if the rewording is
  awkward. Context words ("AWS", "HTTP") are fine, and so are parts of the
  term another card defines ("recurrent neural network: a neural network
  that…").
- **Spell out acronyms**, preferably on the term side.
- **Make it hard enough**: a card that can be guessed without studying
  teaches nothing.
- **Pack in information**: cut what the context already makes clear, and use
  terms defined elsewhere in the deck instead of explaining them again.
- **Cloze is the fallback**, for facts that don't fit term → definition or
  question → answer: sequences, facts with several linked parts, code.
- **Style defaults** (unless the user asks otherwise): capitalize a term only
  if it is always capitalized, and leave off trailing periods.
- Group related cards into decks of roughly 10–100 cards.

### Before → after

- Repeats the term:
  ✗ **shared responsibility model**: which responsibilities belong to the
  cloud provider and which belong to the customer
  ✓ **shared responsibility model**: security framework defining what needs
  to be done by the cloud provider and by the customer
- Describes instead of defining:
  ✗ **static member**: belongs to the type, not any instance; accessed as
  TypeName.Member
  ✓ **static member**: class member held once by the type itself rather than
  once per instance
- Too vague (fits many services):
  ✗ **Azure Batch**: managed service for running large-scale parallel and HPC
  workloads
  ✓ **Azure Batch**: Azure service that queues many independent jobs and runs
  them unattended on an auto-scaled VM pool it manages; named for that
  queue-and-run-in-bulk style of processing
- Name begs the question, but no reason given:
  ✗ **Achilles tendon**: tendon joining the calf muscles to the heel bone
  ✓ **Achilles tendon**: tendon joining the calf muscles to the heel bone;
  named for the Greek hero whose heel was his one vulnerable spot
- Acronym not spelled out:
  ✗ **CIDR**: notation like 10.0.0.0/16
  ✓ **CIDR (Classless Inter-Domain Routing)**: IP addressing that replaced
  fixed A/B/C network classes with prefixes of any length, written
  `address/prefix-bits`

## If the import reports problems

The app lists each problem with its location, e.g.
`folders[0].decks[1].cards[4].cloze: has no deletions like {{c1::answer}}`,
and the user can copy the list back to you. Fix those items and send the whole
pack again (with the same `id` and keys).
