// Anki export, part 1: the app's data as the rows of an Anki collection
// (decks, notes, cards and the review log), without writing anything. Pure,
// so tests can check the mapping; package.js writes the rows to an .apkg.
//
// What maps to what (see also docs/Data.md, "Anki export"):
//
// - Decks: one Anki deck per deck, named by its folder path
//   (`Folder::Subfolder::Deck`), so Anki shows the same tree.
// - Notes: basic notes use the "Flashcards" note type (Front, Back, Add
//   Reverse: "y" when the note's reversed card is exported too); cloze notes
//   "Flashcards Cloze" (Text, Back Extra). Both keep the app's Markdown,
//   HTML-escaped with <br> line breaks, and render it in the card template
//   (cardScript.js). Images become <img src="{name}"> so Anki sees them.
//   The note's guid is its noteId, so a later import can match it.
// - Cards: forward is ord 0 and reverse ord 1; cloze card cN is ord N-1.
//   Never reviewed: new. In SM-2's learning or relearning steps
//   (`card.steps`): the same step in Anki. Otherwise, an interval of a day
//   or more: a review card due on the day of its due date. Shorter: in
//   (re)learning with one step left, due at its due time.
//   Starred cards' notes get the tag "marked"; flagged cards Anki's red flag.
// - Reviews: one revlog row each, its id the review's timestamp. Bad and
//   Missed are Again (1), Effortful Hard (2), Good Good (3). Catch-up
//   reschedules are "Manual" rows. Easy (from SM-2, or reviewed in Anki and
//   imported) is Easy. The card's ease factor is its SM-2 ease
//   (`card.sm2.factor`); for a card without one, and on each revlog row,
//   it's worked out from the grades: 250%, -20 points per Again and -15 per
//   Hard once the card has an interval of a day or more, never below 130%.
//
// Anki days start at DAY_START_HOUR local time; day numbers count from the
// collection's creation (`crt`), set to the start of the earliest day the
// export mentions.

import { getInterval, isReviewed } from '../cardCalculations';
import { clozeOrds } from '../cloze';
import { EASE } from '../grades';
import { MIN_EASE, SM2_DEFAULTS } from '../schedulers/sm2';

export const DAY_START_HOUR = 4;
export const DAY = 24 * 60 * 60 * 1000;

export const BASIC_MODEL_ID = 1765400000001;
export const CLOZE_MODEL_ID = 1765400000002;

const ANKI_EASE = {
	[EASE.BAD]: 1,
	[EASE.MISSED]: 1,
	[EASE.EFFORTFUL]: 2,
	[EASE.GOOD]: 3,
	[EASE.EASY]: 4,
};

// Anki's card.type, card.queue and revlog.type values
export const CARD_TYPE = { NEW: 0, LEARN: 1, REVIEW: 2, RELEARN: 3 };
export const QUEUE = {
	SUSPENDED: -1,
	NEW: 0,
	LEARN: 1,
	REVIEW: 2,
	DAY_LEARN: 3,
};
export const REVLOG_TYPE = { LEARN: 0, REVIEW: 1, RELEARN: 2, MANUAL: 4 };

const STARTING_FACTOR = 2500;
const MIN_FACTOR = 1300;
// Anki doesn't count more than this per review
const MAX_REVIEW_TIME = 60 * 1000;

const MEDIA_RE =
	/!\[([^\]]*)\]\(media:([0-9a-f]{64}\.(?:jpg|png|gif|webp|svg))\)/g;

const escapeHtml = (text) =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Card text as an Anki field: the Markdown HTML-escaped, line breaks as
 * <br>, and images as <img> so Anki knows the card uses them
 * @param {string} text - Markdown, as stored in a note
 * @param {Set<string>} mediaNames - collects the images it uses
 */
export function toField(text = '', mediaNames = new Set()) {
	return escapeHtml(text)
		.replace(MEDIA_RE, (match, alt, name) => {
			mediaNames.add(name);
			const altAttr = alt.replace(/"/g, '&quot;');
			return `<img src="${name}"${altAttr ? ` alt="${altAttr}"` : ''}>`;
		})
		.replace(/\r?\n/g, '<br>');
}

/** The start of the Anki day `time` falls in (local time) */
export function dayStart(time, hour = DAY_START_HOUR) {
	const date = new Date(time);
	if (date.getHours() < hour) date.setDate(date.getDate() - 1);
	date.setHours(hour, 0, 0, 0);
	return date.getTime();
}

/** Anki's interval encoding: whole days, or negative seconds under a day */
export const ankiInterval = (ms) =>
	ms >= DAY ? Math.max(1, Math.round(ms / DAY)) : -Math.round(ms / 1000);

// Unique integer ids, as close to the one asked for as possible
function idAllocator() {
	const used = new Set();
	return (preferred) => {
		let id = Math.round(preferred);
		while (used.has(id)) id++;
		used.add(id);
		return id;
	};
}

// Deck name for Anki: "::" separates levels there
const nameComponent = (name, fallback) =>
	(name || '').replace(/:{2,}/g, ':').trim() || fallback;

export function deckPathName(deck, foldersById) {
	const parts = [nameComponent(deck.deckName, 'Untitled deck')];
	const seen = new Set();
	let folder = foldersById.get(deck.parentFolderId);
	while (folder && !seen.has(folder.folderId)) {
		seen.add(folder.folderId);
		parts.unshift(nameComponent(folder.folderName, 'Untitled folder'));
		folder = foldersById.get(folder.parentFolderId);
	}
	return parts.join('::');
}

function decksInScope(data, { folderId, deckId }) {
	const decks = data.decks || [];
	if (deckId) {
		const deck = decks.find((d) => d.deckId === deckId);
		if (!deck) throw new Error('Deck not found');
		return [deck];
	}
	if (!folderId) return decks;
	const folders = data.folders || [];
	if (!folders.some((f) => f.folderId === folderId)) {
		throw new Error('Folder not found');
	}
	// The folder and every folder under it
	const inside = new Set([folderId]);
	let grew = true;
	while (grew) {
		grew = false;
		folders.forEach((f) => {
			if (!inside.has(f.folderId) && inside.has(f.parentFolderId)) {
				inside.add(f.folderId);
				grew = true;
			}
		});
	}
	return decks.filter((d) => inside.has(d.parentFolderId));
}

// A card's reviews and catch-up reschedules, oldest first, each with the
// interval it set (older reviews may not have stored one)
function timeline(card) {
	const reviews = card.reviews || [];
	const entries = [
		...reviews.map((r) => ({ ...r, kind: 'review' })),
		...(card.reschedules || []).map((r) => ({ ...r, kind: 'reschedule' })),
	].sort((a, b) => a.timestamp - b.timestamp);
	return entries.map((entry, i) => {
		if (Number.isFinite(entry.interval)) return entry;
		const next = entries[i + 1];
		const interval = next
			? next.timestamp - entry.timestamp
			: getInterval(card);
		return { ...entry, interval };
	});
}

/**
 * A card's scheduling in Anki's terms and its review log, from its history
 * @returns {{ card: Object, revlog: Object[] }} card: the Anki card fields
 *   (without ids); revlog: rows without ids or card id
 */
export function ankiScheduling(card, { crt, now, newPosition }) {
	const dayNumber = (time) => Math.floor((time - crt) / DAY);
	const revlog = [];
	let factor = STARTING_FACTOR;
	let lapses = 0;
	let reps = 0;
	let graduated = false;
	let previous = null; // interval before this entry, ms

	timeline(card).forEach((entry) => {
		const lastIvl = previous === null ? 0 : ankiInterval(previous);
		if (entry.kind === 'reschedule') {
			revlog.push({
				timestamp: entry.timestamp,
				ease: 0,
				ivl: ankiInterval(entry.interval),
				lastIvl,
				factor: graduated ? factor : 0,
				time: 0,
				type: REVLOG_TYPE.MANUAL,
			});
			previous = entry.interval;
			return;
		}
		const ease = ANKI_EASE[entry.ease] ?? 1;
		const inReview = previous !== null && previous >= DAY;
		let type = REVLOG_TYPE.LEARN;
		if (inReview) type = REVLOG_TYPE.REVIEW;
		else if (graduated) type = REVLOG_TYPE.RELEARN;
		if (inReview) {
			if (ease === 1) {
				factor -= 200;
				lapses++;
			} else if (ease === 2) {
				factor -= 150;
			}
			factor = Math.max(factor, MIN_FACTOR);
		}
		reps++;
		if (entry.interval >= DAY) graduated = true;
		revlog.push({
			timestamp: entry.timestamp,
			ease,
			ivl: ankiInterval(entry.interval),
			lastIvl,
			factor: graduated ? factor : 0,
			time: Math.round(
				Math.min(
					Math.max(entry.reviewDuration || 0, 0),
					MAX_REVIEW_TIME
				)
			),
			type,
		});
		previous = entry.interval;
	});

	const base = {
		reps,
		lapses,
		left: 0,
		flags: card.isFlagged ? 1 : 0,
	};

	if (!isReviewed(card)) {
		return {
			card: {
				...base,
				type: CARD_TYPE.NEW,
				queue: QUEUE.NEW,
				due: newPosition,
				ivl: 0,
				factor: 0,
			},
			revlog,
		};
	}

	const interval = getInterval(card);
	const whenDue = card.whenDue ?? now;
	const endOfToday = crt + (dayNumber(now) + 1) * DAY;
	const dueToday = whenDue < endOfToday;
	const learningDue = {
		queue: dueToday ? QUEUE.LEARN : QUEUE.DAY_LEARN,
		due: dueToday ? Math.floor(whenDue / 1000) : dayNumber(whenDue),
	};
	// Its SM-2 ease, which went on after the history (or came from Anki)
	const ease =
		card.sm2?.factor >= MIN_EASE
			? Math.round(card.sm2.factor * 1000)
			: factor;

	// In SM-2's steps: the same step in Anki, whose `left` counts the steps
	// still to go (of Anki's default steps, which are the app's until
	// presets). A relearning card's `ivl` is the interval it goes back to
	if (card.steps) {
		const relearning = !!card.steps.relearning;
		const steps = relearning
			? SM2_DEFAULTS.relearnSteps
			: SM2_DEFAULTS.learnSteps;
		return {
			card: {
				...base,
				type: relearning ? CARD_TYPE.RELEARN : CARD_TYPE.LEARN,
				...learningDue,
				ivl: relearning ? Math.max(card.steps.days ?? 1, 1) : 0,
				factor: relearning ? ease : 0,
				left: Math.max(steps.length - (card.steps.at ?? 0), 1),
			},
			revlog,
		};
	}

	if (interval >= DAY) {
		return {
			card: {
				...base,
				type: CARD_TYPE.REVIEW,
				queue: QUEUE.REVIEW,
				due: dayNumber(whenDue),
				ivl: ankiInterval(interval),
				factor: ease,
			},
			revlog,
		};
	}

	// Under a day: one learning step left, so Good graduates it
	return {
		card: {
			...base,
			type: graduated ? CARD_TYPE.RELEARN : CARD_TYPE.LEARN,
			...learningDue,
			ivl: graduated ? 1 : 0,
			factor: graduated ? ease : STARTING_FACTOR,
			left: 1001,
		},
		revlog,
	};
}

/**
 * The rows of an Anki collection for a deck, a folder or everything
 * @param {Object} data - app data, with notes and with reviews on cards
 * @param {{ folderId?: string, deckId?: string }} scope - neither: everything
 * @param {{ now?: number, dayStartHour?: number }} options
 * @returns {{ crt, decks, notes, cards, revlog, mediaNames, notices }}
 *   crt: collection creation (ms); decks: [{ id, name }]; notes: [{ id,
 *   guid, modelId, fields, tags, mod }]; cards: Anki card rows; revlog:
 *   rows; mediaNames: images the notes use; notices: what was left out
 */
export function buildAnkiExport(
	data,
	scope = {},
	{ now = Date.now(), dayStartHour = DAY_START_HOUR } = {}
) {
	const notices = [];
	const notesById = new Map((data.notes || []).map((n) => [n.noteId, n]));
	const foldersById = new Map(
		(data.folders || []).map((f) => [f.folderId, f])
	);
	const scopeDecks = decksInScope(data, scope);

	// Collection creation: the start of the earliest day mentioned
	let earliest = now;
	scopeDecks.forEach((deck) =>
		(deck.cards || []).forEach((card) => {
			(card.reviews || []).forEach((r) => {
				earliest = Math.min(earliest, r.timestamp);
			});
			(card.reschedules || []).forEach((r) => {
				earliest = Math.min(earliest, r.timestamp);
			});
		})
	);
	const crt = dayStart(earliest, dayStartHour);

	// Decks, with unique names (Anki merges decks of the same name)
	const decks = [];
	const deckIdOf = new Map();
	const names = new Set();
	scopeDecks.forEach((deck, i) => {
		const base = deckPathName(deck, foldersById);
		let name = base;
		for (let n = 2; names.has(name.toLowerCase()); n++) {
			name = `${base} (${n})`;
		}
		names.add(name.toLowerCase());
		const id = 1700000000000 + i;
		deckIdOf.set(deck.deckId, id);
		decks.push({ id, name });
	});

	// Which cards go, grouped by note
	const byNote = new Map(); // noteId -> { note, cards: [{ card, deck, ord }] }
	scopeDecks.forEach((deck) => {
		(deck.cards || []).forEach((card) => {
			const note = notesById.get(card.noteId);
			const where = `"${deck.deckName || 'Untitled deck'}"`;
			if (!note) {
				notices.push(`${where}: a card without its note was left out`);
				return;
			}
			let ord;
			if (note.type === 'cloze') {
				if (!clozeOrds(note.text || '').includes(card.ord)) {
					notices.push(
						`${where}: a cloze card whose deletion is gone was left out`
					);
					return;
				}
				ord = card.ord - 1;
			} else {
				ord = card.template === 'reverse' ? 1 : 0;
				if (!note.front?.trim() || !note.back?.trim()) {
					notices.push(
						`${where}: a card with an empty ${note.front?.trim() ? 'back' : 'front'} was left out`
					);
					return;
				}
			}
			if (!byNote.has(note.noteId)) {
				byNote.set(note.noteId, { note, cards: [] });
			}
			byNote.get(note.noteId).cards.push({ card, deck, ord });
		});
	});

	const noteId = idAllocator();
	const cardId = idAllocator();
	const revlogId = idAllocator();
	const mediaNames = new Set();
	const notes = [];
	const cards = [];
	const revlog = [];
	let newPosition = 0;

	byNote.forEach(({ note, cards: noteCards }) => {
		const cloze = note.type === 'cloze';
		const hasReverse = noteCards.some((c) => c.ord === 1);
		const fields = cloze
			? [toField(note.text, mediaNames), toField(note.extra, mediaNames)]
			: [
					toField(note.front, mediaNames),
					toField(note.back, mediaNames),
					hasReverse ? 'y' : '',
				];
		if (!cloze && !noteCards.some((c) => c.ord === 0)) {
			notices.push(
				'A reversed card whose forward card is in another deck went without it; Anki may add the forward card when the note is edited there'
			);
		}
		const tags = [
			...(note.tags || []),
			...(noteCards.some((c) => c.card.isStarred) ? ['marked'] : []),
		];
		const firstCreated = Math.min(
			...noteCards.map((c) => c.card.createdAt || now)
		);
		const nid = noteId(note.createdAt || firstCreated);
		notes.push({
			id: nid,
			guid: note.ankiGuid || note.noteId,
			modelId: cloze ? CLOZE_MODEL_ID : BASIC_MODEL_ID,
			fields,
			tags,
			mod: Math.floor((note.updatedAt || now) / 1000),
		});

		noteCards.forEach(({ card, deck, ord }) => {
			const id = cardId(card.createdAt || nid);
			const scheduling = ankiScheduling(card, {
				crt,
				now,
				newPosition: isReviewed(card) ? 0 : ++newPosition,
			});
			cards.push({
				id,
				nid,
				did: deckIdOf.get(deck.deckId),
				ord,
				mod: Math.floor(now / 1000),
				...scheduling.card,
				// Suspended in Anki and imported: suspended again
				...(card.suspended && { queue: QUEUE.SUSPENDED }),
			});
			scheduling.revlog.forEach(({ timestamp, ...row }) => {
				revlog.push({ id: revlogId(timestamp), cid: id, ...row });
			});
		});
	});

	return {
		crt,
		decks,
		notes,
		cards,
		revlog,
		mediaNames: [...mediaNames],
		notices,
	};
}
