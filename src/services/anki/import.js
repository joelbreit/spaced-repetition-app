// Anki import, part 2: what an Anki package (read.js) changes in the app's
// data. Pure, so tests can check it; the preview and the import both run it.
//
// - Notes match by guid: the app's notes went to Anki with their noteId as
//   guid; notes first made in Anki keep theirs as `ankiGuid`. Cards match by
//   (note, ord): forward 0, reverse 1, cloze cN ord N-1.
// - Reviews: every revlog answer the app doesn't have becomes a review
//   (`reviewId` "anki-<revlog id>", `source: "anki"`). Ones the app sent to
//   Anki come back with the same timestamp and are recognised by it.
// - Scheduling: if Anki has something newer than the card's last review or
//   catch-up here, the card takes Anki's due date, interval, ease factor
//   (`sm2.factor`) and FSRS memory state (`fsrs`). Otherwise it keeps its
//   own and only gains the older reviews. A new due date set in Anki ("Set
//   due date", "Forget") after the last review becomes a catch-up entry, so
//   it can be undone like one.
// - Flags and suspension: Anki's if the card changed there since it last
//   changed here.
// - Text and tags: Anki's if the note was edited there since it was last
//   changed here. Fields go back from HTML to Markdown; images Anki added
//   become the app's images. Stars come back from the tag "marked".
// - New notes and cards: added, in the deck where the note's other cards
//   are, or the one most of their Anki deck's cards are in, or a deck (and
//   folders) of the Anki deck's name.
// - Nothing is deleted, except cloze cards whose number left the text
//   (as when editing here). Notes the app deleted since exporting them
//   aren't brought back.

import { countLapses, getInterval, MIN_INTERVAL } from '../cardCalculations';
import { clozeOrds } from '../cloze';
import { REVIEW_SOURCE_ANKI } from '../grades';
import { SM2_DEFAULTS } from '../schedulers/sm2';
import { isMediaName } from '../media';
import { newCardId, newNoteId } from '../notes';
import { CARD_TYPE, DAY, DAY_START_HOUR, deckPathName, QUEUE } from './export';

const HOUR = 60 * 60 * 1000;
// A review the app exported comes back at its timestamp, give or take the
// milliseconds added to keep revlog ids unique
const SAME_REVIEW_MS = 1000;

const REVLOG_KINDS = ['learn', 'review', 'relearn', 'filtered'];
const REVLOG_MANUAL = 4; // "Set due date", "Forget"
const REVLOG_RESCHEDULED = 5; // FSRS rescheduling cards

// Notes from the app have its ids as guids: a UUID, or note-… from cards
// that existed before notes did
const APP_NOTE_ID_RE =
	/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|note-.+)$/i;

const IMAGE_EXTENSIONS = /\.(?:jpe?g|png|gif|webp|svg)$/i;
const IMG_SRC_RE = /<img\b[^>]*?\bsrc\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;

const MARKED = 'marked';

// ---------------------------------------------------------------------------
// Fields: Anki's HTML back to the app's Markdown

const ENTITIES = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	ensp: ' ',
	emsp: ' ',
	thinsp: ' ',
	ndash: '–',
	mdash: '—',
	hellip: '…',
	lsquo: '‘',
	rsquo: '’',
	ldquo: '“',
	rdquo: '”',
	times: '×',
	middot: '·',
	deg: '°',
};

export function decodeEntities(text) {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
		if (entity[0] === '#') {
			const code =
				entity[1] === 'x' || entity[1] === 'X'
					? parseInt(entity.slice(2), 16)
					: parseInt(entity.slice(1), 10);
			if (code === 0xa0) return ' ';
			try {
				return String.fromCodePoint(code);
			} catch {
				return match;
			}
		}
		return ENTITIES[entity.toLowerCase()] ?? match;
	});
}

const attribute = (attrs, name) => {
	const match = new RegExp(
		`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`,
		'i'
	).exec(attrs);
	return match ? decodeEntities(match[2] ?? match[3] ?? match[4] ?? '') : '';
};

/** Image names a field's HTML uses, as written there */
const imageSources = (html) =>
	[...html.matchAll(IMG_SRC_RE)].map((m) =>
		decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
	);

/**
 * An Anki field as the app's Markdown: the inverse of toField() for text
 * the app exported, and a plain reading of what Anki's editor writes (line
 * breaks, bold, italics, links, lists; other markup is dropped, keeping its
 * text)
 * @param {string} html - the field
 * @param {(src: string) => string|null} imageName - the app's name for an
 *   image Anki calls `src`, or null if there isn't one
 * @returns {{ text: string, missing: string[] }} missing: images left out
 */
export function fromField(html = '', imageName = () => null) {
	const missing = [];
	const links = [];
	const source = html
		.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
		.replace(/<!--[\s\S]*?-->/g, '');
	let out = '';
	let last = 0;
	const TAG_RE = /<(\/?)([a-z][a-z0-9]*)\b([^>]*)>/gi;
	for (const match of source.matchAll(TAG_RE)) {
		out += decodeEntities(source.slice(last, match.index));
		last = match.index + match[0].length;
		const closing = match[1] === '/';
		const tag = match[2].toLowerCase();
		const attrs = match[3];
		switch (tag) {
			case 'br':
				out += '\n';
				break;
			case 'div':
			case 'p':
			case 'tr':
				if (!closing) out += '\n';
				break;
			case 'li':
				if (!closing) out += '\n- ';
				break;
			case 'b':
			case 'strong':
				out += '**';
				break;
			case 'i':
			case 'em':
				out += '*';
				break;
			case 'code':
				out += '`';
				break;
			case 'a':
				if (closing) {
					const href = links.pop();
					if (href) out += `](${href})`;
				} else {
					const href = attribute(attrs, 'href');
					links.push(href);
					if (href) out += '[';
				}
				break;
			case 'img': {
				const src = attribute(attrs, 'src');
				const name = isMediaName(src) ? src : imageName(src);
				if (name) {
					const alt = attribute(attrs, 'alt').replace(/[[\]\\]/g, '');
					out += `![${alt}](media:${name})`;
				} else if (src) {
					missing.push(src);
				}
				break;
			}
			default:
				break;
		}
	}
	out += decodeEntities(source.slice(last));
	const text = out
		.replace(/\r\n?/g, '\n')
		.replace(/[ \t]+$/gm, '')
		.replace(/^\n+|\s+$/g, '');
	return { text, missing };
}

/**
 * Images in an Anki package that its notes use and the app would have to
 * store: not ones the app exported (named by their hash), which it has
 * @returns {string[]} names as Anki has them
 */
export function ankiImageNames(col) {
	const names = new Set();
	const inPackage = new Set(col.mediaNames);
	col.notes.forEach((note) =>
		note.fields.forEach((field) =>
			imageSources(field).forEach((src) => {
				if (
					!isMediaName(src) &&
					IMAGE_EXTENSIONS.test(src) &&
					inPackage.has(src)
				) {
					names.add(src);
				}
			})
		)
	);
	return [...names];
}

// ---------------------------------------------------------------------------
// Scheduling

const normalize = (text) => (text ?? '').replace(/\r\n?/g, '\n').trim();

/** Anki's revlog interval (days, or negative seconds) in ms */
const revlogInterval = (ivl) =>
	ivl > 0 ? ivl * DAY : ivl < 0 ? -ivl * 1000 : undefined;

/** Day number → the time that Anki day starts (local time) */
function dayStarts(crt, hour) {
	const created = new Date(crt * 1000 - hour * HOUR);
	return (day) =>
		new Date(
			created.getFullYear(),
			created.getMonth(),
			created.getDate() + day,
			hour
		).getTime();
}

const isAnswer = (row) =>
	row.ease >= 1 && row.ease <= 4 && row.type >= 0 && row.type <= 3;
const isManual = (row) =>
	!isAnswer(row) &&
	(row.type === REVLOG_MANUAL || row.type === REVLOG_RESCHEDULED);

function reviewFromRow(row, scheduler) {
	const review = {
		reviewId: `anki-${row.id}`,
		timestamp: row.id,
		ease: row.ease,
		reviewDuration: Math.max(0, row.time || 0),
		kind: REVLOG_KINDS[row.type],
		scheduler,
		source: REVIEW_SOURCE_ANKI,
	};
	const interval = revlogInterval(row.ivl);
	if (interval !== undefined) review.interval = interval;
	return review;
}

// Where an Anki card stands: its due date and interval, given its last
// review. A card in a filtered deck has its own deck's due date in odue.
function ankiSchedule(ankiCard, { dayStart, lastReviewed, now }) {
	const due = ankiCard.odid && ankiCard.odue ? ankiCard.odue : ankiCard.due;
	if (ankiCard.type === CARD_TYPE.REVIEW) {
		return {
			whenDue: dayStart(due),
			interval: Math.max(ankiCard.ivl, 1) * DAY,
		};
	}
	// (Re)learning: due in seconds, or on a day number if not due today
	const whenDue = due > 1e9 ? due * 1000 : dayStart(due);
	return {
		whenDue,
		interval: Math.max(whenDue - (lastReviewed ?? now), MIN_INTERVAL),
	};
}

// Anki's step position, as `card.steps`: `left` counts the steps still to
// go (any thousands are an old count for today), of Anki's default steps,
// which are the app's until presets. A relearning card's `ivl` is the
// interval it goes back to. Null for a card in no steps
function stepsOf(ankiCard) {
	const remaining = ankiCard.left % 1000;
	if (ankiCard.type === CARD_TYPE.LEARN) {
		return {
			at: Math.max(SM2_DEFAULTS.learnSteps.length - remaining, 0),
		};
	}
	if (ankiCard.type === CARD_TYPE.RELEARN) {
		return {
			at: Math.max(SM2_DEFAULTS.relearnSteps.length - remaining, 0),
			relearning: true,
			days: Math.max(ankiCard.ivl, 1),
		};
	}
	return null;
}

const memoryOf = (ankiCard) => {
	const { s, d } = ankiCard.data || {};
	return Number.isFinite(s) && Number.isFinite(d)
		? { s, d, seeded: false }
		: null;
};

const byTime = (a, b) => a.timestamp - b.timestamp;

/**
 * A card (the app's, or a new one) with what Anki knows about it
 * @returns {{ card, added: number, scheduled: boolean, flagChanged,
 *   suspendChanged }}
 */
function mergeCard(card, ankiCard, rows, ctx) {
	const isNew = !card.reviews?.length && !card.reschedules?.length;
	const known = [...(card.reviews || []), ...(card.reschedules || [])];
	const knownIds = new Set(known.map((e) => e.reviewId));
	const isKnown = (row) =>
		knownIds.has(`anki-${row.id}`) ||
		known.some((e) => Math.abs(e.timestamp - row.id) <= SAME_REVIEW_MS);
	const fresh = rows.filter((row) => !isKnown(row));
	const scheduler = memoryOf(ankiCard) ? 'fsrs' : 'sm2';
	const added = fresh
		.filter(isAnswer)
		.map((r) => reviewFromRow(r, scheduler));
	const reviews = [...(card.reviews || []), ...added].sort(byTime);

	const appLatest = Math.max(0, ...known.map((e) => e.timestamp));
	const newest = fresh[fresh.length - 1];
	// Anki's state counts if it has something newer than the app does, or
	// the card is new to the app
	const ankiWins = ctx.created || (newest && newest.id > appLatest);

	const next = { ...card };
	if (added.length) next.reviews = reviews;
	if (added.length || ankiWins) {
		next.reps = reviews.length;
		next.lapses = countLapses({ ...card, reviews });
	}

	if (ankiWins) {
		const lastReviewed = reviews.length
			? reviews[reviews.length - 1].timestamp
			: undefined;
		if (ankiCard.type === CARD_TYPE.NEW) {
			if (reviews.length) {
				// Reset in Anki ("Forget"): due again now
				next.interval = MIN_INTERVAL;
				next.whenDue = newest ? newest.id : ctx.now;
				next.lastReviewed = lastReviewed;
			} else {
				['interval', 'reps', 'lapses', 'lastReviewed'].forEach(
					(f) => delete next[f]
				);
				next.whenDue = card.whenDue ?? ctx.now;
			}
		} else {
			const schedule = ankiSchedule(ankiCard, {
				dayStart: ctx.dayStart,
				lastReviewed,
				now: ctx.now,
			});
			next.whenDue = schedule.whenDue;
			next.interval = schedule.interval;
			next.lastReviewed = lastReviewed;
			// A new due date set in Anki after the last review: a catch-up
			if (!ctx.created && newest && isManual(newest)) {
				next.reschedules = [
					...(card.reschedules || []),
					{
						reviewId: `anki-${newest.id}`,
						type: 'reschedule',
						timestamp: newest.id,
						interval: schedule.interval,
						lastInterval: isNew ? null : getInterval(card),
						previousWhenDue: card.whenDue,
						source: REVIEW_SOURCE_ANKI,
					},
				];
			}
		}
		const steps = stepsOf(ankiCard);
		if (steps) next.steps = steps;
		else delete next.steps;
		if (ankiCard.factor > 0) next.sm2 = { factor: ankiCard.factor / 1000 };
		const memory = memoryOf(ankiCard);
		if (memory) next.fsrs = memory;
	}

	// Flag and suspension: Anki's if it changed the card last
	let flagChanged = false;
	let suspendChanged = false;
	if (ctx.created || ankiCard.mod * 1000 > (card.updatedAt ?? 0)) {
		const flagged = ankiCard.flags !== 0;
		if (flagged !== !!card.isFlagged) {
			flagChanged = !ctx.created;
			if (flagged) next.isFlagged = true;
			else delete next.isFlagged;
		}
		const suspended = ankiCard.queue === QUEUE.SUSPENDED;
		if (suspended !== !!card.suspended) {
			suspendChanged = !ctx.created;
			if (suspended) next.suspended = true;
			else delete next.suspended;
		}
	}

	return {
		card: next,
		added: added.length,
		scheduled: ankiWins && !ctx.created,
		flagChanged,
		suspendChanged,
	};
}

// ---------------------------------------------------------------------------

const newContainerId = (now) =>
	`${now}-${Math.random().toString(36).slice(2, 11)}`;

const sameTags = (a = [], b = []) =>
	a.length === b.length &&
	[...a].sort().join('\n') === [...b].sort().join('\n');

// The app's template (and cloze ord) for an Anki card ord, or null
function templateFor(isCloze, ord, text) {
	if (isCloze) {
		return clozeOrds(text).includes(ord + 1)
			? { template: 'cloze', ord: ord + 1 }
			: null;
	}
	if (ord === 0) return { template: 'forward' };
	if (ord === 1) return { template: 'reverse' };
	return null;
}

const ankiOrdOf = (card) =>
	card.template === 'cloze'
		? card.ord - 1
		: card.template === 'reverse'
			? 1
			: 0;

/**
 * What importing an Anki package does to the app's data
 * @param {Object} data - app data, with notes and reviews on cards
 * @param {Object} col - readAnkiPackage()
 * @param {{ now?: number, imageNames?: Map<string, string>,
 *   dayStartHour?: number }} options - imageNames: Anki image name → the
 *   app's (prepared from ankiImageNames())
 * @returns {{ data, summary, notices: string[], imagesUsed: Set<string> }}
 *   imagesUsed: the app names of images the import needs stored
 */
export function planAnkiImport(
	data,
	col,
	{ now = Date.now(), imageNames = new Map(), dayStartHour } = {}
) {
	const notices = [];
	const summary = {
		reviewsAdded: 0,
		cardsWithReviews: 0,
		scheduled: 0,
		notesUpdated: 0,
		notesCreated: 0,
		cardsCreated: 0,
		flagsChanged: 0,
		suspensionsChanged: 0,
		starsChanged: 0,
		decksCreated: [],
		foldersCreated: 0,
		textChanges: [], // { before, after } (the front, or cloze text)
		deletedCards: [], // { front }
		keptAppText: 0,
		skippedDeletedNotes: 0,
		skippedCards: 0,
		imagesNotInPackage: 0,
		imagesUnsupported: 0,
	};
	const imagesUsed = new Set();
	const hour = dayStartHour ?? col.rollover ?? DAY_START_HOUR;
	const ctxBase = { now, dayStart: dayStarts(col.crt, hour) };

	let folders = [...(data.folders || [])];
	let notes = [...(data.notes || [])];
	const decks = (data.decks || []).map((d) => ({
		...d,
		cards: [...(d.cards || [])],
	}));
	const deckById = new Map(decks.map((d) => [d.deckId, d]));
	const noteIndex = new Map(notes.map((n, i) => [n.ankiGuid || n.noteId, i]));
	const cardsOfNote = new Map(); // noteId → [{ card, deck }]
	decks.forEach((deck) =>
		deck.cards.forEach((card) => {
			if (!cardsOfNote.has(card.noteId)) cardsOfNote.set(card.noteId, []);
			cardsOfNote.get(card.noteId).push({ card, deck });
		})
	);
	const replaceCard = (deck, cardId, card) => {
		const i = deck.cards.findIndex((c) => c.cardId === cardId);
		deck.cards[i] = card;
	};

	const cardsByNote = new Map();
	col.cards.forEach((c) => {
		if (!cardsByNote.has(c.nid)) cardsByNote.set(c.nid, []);
		cardsByNote.get(c.nid).push(c);
	});
	const rowsByCard = new Map();
	col.revlog.forEach((r) => {
		if (!rowsByCard.has(r.cid)) rowsByCard.set(r.cid, []);
		rowsByCard.get(r.cid).push(r);
	});

	const inPackage = new Set(col.mediaNames);
	// Images left out: not in the package, or not a kind the app takes
	// (ones that couldn't be prepared were reported then)
	const countMissing = (missing) =>
		missing.forEach((src) => {
			if (!inPackage.has(src)) summary.imagesNotInPackage++;
			else if (!IMAGE_EXTENSIONS.test(src)) summary.imagesUnsupported++;
		});
	const toText = (html) => fromField(html, (src) => imageNames.get(src));
	const noteText = (ankiNote, cloze) => {
		const [a = '', b = ''] = ankiNote.fields;
		const first = toText(a);
		const second = toText(b);
		const missing = [...first.missing, ...second.missing];
		return cloze
			? { text: { text: first.text, extra: second.text }, missing }
			: { text: { front: first.text, back: second.text }, missing };
	};
	const useImages = (text) =>
		Object.values(text).forEach((value) =>
			[...value.matchAll(/\(media:([^)]+)\)/g)].forEach((m) =>
				imagesUsed.add(m[1])
			)
		);
	const deckOf = (ankiCard) => ankiCard.odid || ankiCard.did;

	// Anki deck → app deck, by where its matched cards are
	const votes = new Map(); // Anki deck id → Map(deckId → count)
	const vote = (ankiCard, deckId) => {
		const did = deckOf(ankiCard);
		if (!votes.has(did)) votes.set(did, new Map());
		const counts = votes.get(did);
		counts.set(deckId, (counts.get(deckId) || 0) + 1);
	};

	const pendingNew = []; // notes, or cards of matched notes, placed later
	const changedNotes = new Set();

	// 1. Notes the app has
	col.notes.forEach((ankiNote) => {
		const noteType = col.noteTypes.get(ankiNote.mid);
		const cloze = !!noteType?.cloze;
		const index = noteIndex.get(ankiNote.guid);
		if (index === undefined) {
			if (APP_NOTE_ID_RE.test(ankiNote.guid)) {
				summary.skippedDeletedNotes++;
			} else {
				pendingNew.push({ ankiNote, cloze });
			}
			return;
		}
		let note = notes[index];
		const placed = cardsOfNote.get(note.noteId) || [];
		if ((note.type === 'cloze') !== cloze) {
			notices.push(
				`A ${note.type === 'cloze' ? 'cloze' : 'basic'} note became the other kind in Anki; its text wasn't changed`
			);
		}
		const ankiNewer = ankiNote.mod * 1000 > (note.updatedAt ?? 0);

		// Text
		if ((note.type === 'cloze') === cloze) {
			const { text, missing } = noteText(ankiNote, cloze);
			const changed = cloze
				? normalize(text.text) !== normalize(note.text) ||
					normalize(text.extra) !== normalize(note.extra)
				: normalize(text.front) !== normalize(note.front) ||
					normalize(text.back) !== normalize(note.back);
			if (changed && ankiNewer) {
				countMissing(missing);
				// The field that changed, the first if both did
				const [field] = (
					cloze ? ['text', 'extra'] : ['front', 'back']
				).filter((f) => normalize(text[f]) !== normalize(note[f]));
				summary.textChanges.push({
					before: note[field] ?? '',
					after: text[field],
				});
				note = cloze
					? { ...note, text: text.text, extra: text.extra }
					: { ...note, front: text.front, back: text.back };
				if (cloze && !text.extra) delete note.extra;
				useImages(text);
				changedNotes.add(note.noteId);
			} else if (changed) {
				summary.keptAppText++;
			}
		}

		// Tags and stars
		if (ankiNewer) {
			const tags = ankiNote.tags.filter(
				(t) => t.toLowerCase() !== MARKED
			);
			if (!sameTags(tags, note.tags)) {
				note = { ...note };
				if (tags.length) note.tags = tags;
				else delete note.tags;
				changedNotes.add(note.noteId);
			}
			const marked = ankiNote.tags.some(
				(t) => t.toLowerCase() === MARKED
			);
			const starred = placed.some(({ card }) => card.isStarred);
			if (marked !== starred && placed.length) {
				summary.starsChanged++;
				placed.forEach(({ card, deck }) => {
					const next = { ...card };
					if (marked) next.isStarred = true;
					else delete next.isStarred;
					replaceCard(deck, card.cardId, next);
				});
			}
		}
		notes[index] = note;

		// Cards
		const ankiCards = cardsByNote.get(ankiNote.id) || [];
		ankiCards.forEach((ankiCard) => {
			const match = (cardsOfNote.get(note.noteId) || []).find(
				({ card }) => ankiOrdOf(card) === ankiCard.ord
			);
			if (!match) {
				pendingNew.push({
					ankiNote,
					cloze,
					ankiCard,
					noteId: note.noteId,
				});
				return;
			}
			vote(ankiCard, match.deck.deckId);
			const current = match.deck.cards.find(
				(c) => c.cardId === match.card.cardId
			);
			const merged = mergeCard(
				current,
				ankiCard,
				rowsByCard.get(ankiCard.id) || [],
				{ ...ctxBase, created: false }
			);
			if (merged.added) {
				summary.reviewsAdded += merged.added;
				summary.cardsWithReviews++;
			}
			if (merged.scheduled) summary.scheduled++;
			if (merged.flagChanged) summary.flagsChanged++;
			if (merged.suspendChanged) summary.suspensionsChanged++;
			replaceCard(match.deck, current.cardId, merged.card);
		});

		// Cloze numbers that left the text go, as when editing here
		if (cloze && changedNotes.has(note.noteId)) {
			const keep = new Set(clozeOrds(note.text));
			const gone = (cardsOfNote.get(note.noteId) || []).filter(
				({ card }) => !keep.has(card.ord)
			);
			gone.forEach(({ card, deck }) => {
				summary.deletedCards.push({ front: card.front ?? note.text });
				deck.cards = deck.cards.filter((c) => c.cardId !== card.cardId);
			});
			if (gone.length) {
				cardsOfNote.set(
					note.noteId,
					cardsOfNote
						.get(note.noteId)
						.filter((p) => !gone.includes(p))
				);
			}
		}
	});
	summary.notesUpdated = changedNotes.size;

	// 2. Decks for new cards
	const folderKey = (name, parentId) =>
		`${parentId ?? ''}\n${name.toLowerCase()}`;
	const folderByKey = new Map(
		folders.map((f) => [folderKey(f.folderName || '', f.parentFolderId), f])
	);
	const foldersById = () => new Map(folders.map((f) => [f.folderId, f]));
	const deckByPath = new Map();
	const indexDeckPaths = () => {
		const byId = foldersById();
		deckByPath.clear();
		decks.forEach((d) =>
			deckByPath.set(deckPathName(d, byId).toLowerCase(), d)
		);
	};
	indexDeckPaths();
	const deckForAnkiDeck = new Map();
	const appDeckFor = (did) => {
		if (deckForAnkiDeck.has(did)) return deckForAnkiDeck.get(did);
		let deck = null;
		const counts = votes.get(did);
		if (counts) {
			const [best] = [...counts].sort((a, b) => b[1] - a[1])[0];
			deck = deckById.get(best);
		}
		const path = col.decks.get(did) || 'Default';
		deck ??= deckByPath.get(path.toLowerCase()) ?? null;
		if (!deck) {
			const parts = path.split('::').map((p) => p.trim() || 'Untitled');
			let parentId = null;
			parts.slice(0, -1).forEach((name) => {
				let folder = folderByKey.get(folderKey(name, parentId));
				if (!folder) {
					folder = {
						folderId: newContainerId(now),
						folderName: name,
						folderSymbol: 'folder',
						folderColor: 'teal',
						parentFolderId: parentId,
						createdAt: now,
					};
					folders = [...folders, folder];
					folderByKey.set(folderKey(name, parentId), folder);
					summary.foldersCreated++;
				}
				parentId = folder.folderId;
			});
			deck = {
				deckId: newContainerId(now),
				deckName: parts[parts.length - 1],
				deckSymbol: 'book-open',
				deckColor: 'teal',
				parentFolderId: parentId,
				createdAt: now,
				cards: [],
			};
			decks.push(deck);
			deckById.set(deck.deckId, deck);
			summary.decksCreated.push(path);
			indexDeckPaths();
		}
		deckForAnkiDeck.set(did, deck);
		return deck;
	};

	const addCard = (ankiCard, note, cloze) => {
		const where = templateFor(cloze, ankiCard.ord, note.text);
		if (!where) {
			summary.skippedCards++;
			return;
		}
		const existing = cardsOfNote.get(note.noteId) || [];
		const deck = existing.length
			? existing[0].deck
			: appDeckFor(deckOf(ankiCard));
		const card = {
			cardId: newCardId(ankiCard.id),
			noteId: note.noteId,
			template: where.template,
			...(where.ord && { ord: where.ord }),
			reviews: [],
			whenDue: now,
			createdAt: ankiCard.id,
		};
		const merged = mergeCard(
			card,
			ankiCard,
			rowsByCard.get(ankiCard.id) || [],
			{ ...ctxBase, created: true }
		);
		if (merged.added) {
			summary.reviewsAdded += merged.added;
			summary.cardsWithReviews++;
		}
		deck.cards.push(merged.card);
		if (!cardsOfNote.has(note.noteId)) cardsOfNote.set(note.noteId, []);
		cardsOfNote.get(note.noteId).push({ card: merged.card, deck });
		summary.cardsCreated++;
		return merged.card;
	};

	// 3. New cards of notes the app has, then new notes
	pendingNew.forEach(({ ankiNote, cloze, ankiCard, noteId }) => {
		if (ankiCard) {
			const note = notes.find((n) => n.noteId === noteId);
			addCard(ankiCard, note, cloze);
			return;
		}
		const { text, missing } = noteText(ankiNote, cloze);
		const empty = Object.values(text).every((v) => !v.trim());
		const ankiCards = cardsByNote.get(ankiNote.id) || [];
		if (empty || !ankiCards.length) {
			summary.skippedCards += ankiCards.length;
			return;
		}
		countMissing(missing);
		const note = {
			noteId: newNoteId(),
			ankiGuid: ankiNote.guid,
			...(cloze
				? {
						type: 'cloze',
						text: text.text,
						...(text.extra && { extra: text.extra }),
					}
				: { front: text.front, back: text.back }),
			createdAt: ankiNote.id,
		};
		const tags = ankiNote.tags.filter((t) => t.toLowerCase() !== MARKED);
		if (tags.length) note.tags = tags;
		const marked = ankiNote.tags.length !== tags.length;
		const added = ankiCards
			.map((c) => addCard(c, note, cloze))
			.filter(Boolean);
		if (!added.length) return;
		if (marked) added.forEach((card) => (card.isStarred = true));
		useImages(text);
		notes = [...notes, note];
		noteIndex.set(note.ankiGuid, notes.length - 1);
		summary.notesCreated++;
	});

	if (summary.skippedDeletedNotes) {
		notices.push(
			`${summary.skippedDeletedNotes} note${summary.skippedDeletedNotes === 1 ? ' was' : 's were'} deleted here after going to Anki, and stay${summary.skippedDeletedNotes === 1 ? 's' : ''} deleted`
		);
	}
	if (summary.keptAppText) {
		notices.push(
			`${summary.keptAppText} note${summary.keptAppText === 1 ? ' was' : 's were'} edited in Anki but changed here more recently; the text here was kept`
		);
	}
	if (summary.skippedCards) {
		notices.push(
			`${summary.skippedCards} card${summary.skippedCards === 1 ? '' : 's'} couldn't be brought in: only a note's first two templates (forward and reverse) and cloze numbers in its text become cards here, and empty notes are left out`
		);
	}
	if (summary.imagesNotInPackage) {
		notices.push(
			`${summary.imagesNotInPackage} image${summary.imagesNotInPackage === 1 ? " wasn't" : "s weren't"} in the package and ${summary.imagesNotInPackage === 1 ? 'was' : 'were'} left out (in Anki, export with "Include media" on)`
		);
	}
	if (summary.imagesUnsupported) {
		notices.push(
			`${summary.imagesUnsupported} image${summary.imagesUnsupported === 1 ? ' was' : 's were'} left out: cards here take JPEG, PNG, GIF, WebP and SVG images`
		);
	}
	const reviewedHere = decks.some((d) =>
		d.cards.some((c) => c.reviews?.length)
	);
	if (!col.revlog.length && reviewedHere) {
		notices.push(
			'This package has no review history, so no progress came in. In Anki, export again with "Include scheduling information" on'
		);
	}

	return {
		data: { ...data, folders, notes, decks },
		summary,
		notices,
		imagesUsed,
	};
}
