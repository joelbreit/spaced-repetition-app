// Schedulers decide when a card comes back. Each deck picks one with
// `deck.scheduler` (docs/Data.md, v11); a deck without one, or with one this
// version doesn't know, uses Elastic.
//
// A scheduler is { id, label, description, grades, review(card, ease, ctx) }:
// `grades` are its buttons, left to right. ctx is
// { now, active }: `active` is whether it's the deck's own scheduler. As the
// deck's own, review returns:
//
//   interval   ms until the card is due again
//   whenDue    optional: when it's due, if not now + interval (e.g. at the
//              start of a day)
//   state      optional: fields it sets on the card, its own (such as
//              { sm2: { factor } }) and `steps`; a field set to undefined is
//              removed
//   kind       optional: the review's kind ('learn' | 'review' | 'relearn'),
//              if the scheduler knows better than the card's interval
//
// Every scheduler reviews every card, whichever one the deck uses: each keeps
// its own state up to date, so switching a deck's scheduler loses nothing.
// Only the deck's own scheduler sets the interval, due date and `steps`;
// the others return only `state` with their own fields.

import { getReps, isLapse, reviewKind } from '../cardCalculations';
import { decksUnder } from '../folderTree';
import elastic from './elastic';
import sm2 from './sm2';

export const SCHEDULERS = {
	[elastic.id]: elastic,
	[sm2.id]: sm2,
};

export const DEFAULT_SCHEDULER = elastic.id;

export function getScheduler(deck) {
	return SCHEDULERS[deck?.scheduler] ?? SCHEDULERS[DEFAULT_SCHEDULER];
}

/** The grade buttons for cards in this deck, left to right. */
export function gradesFor(deck) {
	return getScheduler(deck).grades;
}

/**
 * The deck with this scheduler. The default isn't stored: a deck without
 * one uses it.
 */
export function withScheduler(deck, schedulerId) {
	const { scheduler: _old, ...rest } = deck;
	return schedulerId === DEFAULT_SCHEDULER
		? rest
		: { ...rest, scheduler: schedulerId };
}

/**
 * The data with these decks on this scheduler; the rest as they were. A deck
 * that already uses it is left as it is, so it isn't saved again.
 * @param {Object} data - app data
 * @param {Iterable<string>} deckIds
 * @param {string} schedulerId
 */
export function withDecksScheduler(data, deckIds, schedulerId) {
	if (!SCHEDULERS[schedulerId]) return data;
	const ids = new Set(deckIds);
	return {
		...data,
		decks: (data.decks || []).map((deck) =>
			ids.has(deck.deckId) && getScheduler(deck).id !== schedulerId
				? withScheduler(deck, schedulerId)
				: deck
		),
	};
}

/**
 * The scheduler a new deck in this folder starts with: the one every deck
 * already there uses, at any depth, if they agree. A folder with no decks
 * asks the folder it's in, up to the top level, where it's every deck.
 * Otherwise, the default. Archived decks don't count.
 * @param {Object} data - app data
 * @param {string|null} parentFolderId - where the deck goes; null for the top
 */
export function schedulerForNewDeck(data, parentFolderId) {
	const folders = new Map((data?.folders || []).map((f) => [f.folderId, f]));
	const seen = new Set();
	let folderId = parentFolderId ?? null;
	for (;;) {
		const ids = new Set(
			decksUnder(data, folderId)
				.filter((d) => !d.isArchived)
				.map((d) => getScheduler(d).id)
		);
		if (ids.size === 1) return [...ids][0];
		if (ids.size > 1 || !folderId || seen.has(folderId)) {
			return DEFAULT_SCHEDULER;
		}
		seen.add(folderId);
		folderId = folders.get(folderId)?.parentFolderId ?? null;
	}
}

/**
 * The interval each grade would give the card now, for the grade buttons.
 * @returns {Object} ease → interval (ms)
 */
export function gradeIntervals(card, deck, eases, now = Date.now()) {
	const scheduler = getScheduler(deck);
	return Object.fromEntries(
		eases.map((ease) => [
			ease,
			scheduler.review(card, ease, { now, active: true }).interval,
		])
	);
}

/**
 * The card as it will be after this grade: the review appended, every
 * scheduler's state updated, and the next interval and due date set by the
 * deck's scheduler. Shared by recording a review and previewing its stats.
 * @param {Object} card
 * @param {number} ease - a grade from EASE
 * @param {Object} options
 * @param {Object} options.deck - the deck the card is in (for its scheduler)
 * @param {number} [options.timestamp] - when it was graded
 * @param {number} [options.reviewDuration] - ms spent on the card
 */
export function applyReview(
	card,
	ease,
	{ deck, timestamp = Date.now(), reviewDuration = 0 } = {}
) {
	const active = getScheduler(deck);

	let outcome;
	const state = {};
	Object.values(SCHEDULERS).forEach((scheduler) => {
		const isActive = scheduler === active;
		const result = scheduler.review(card, ease, {
			now: timestamp,
			active: isActive,
		});
		Object.assign(state, result.state);
		if (isActive) outcome = result;
	});

	const { interval } = outcome;
	const kind = outcome.kind ?? reviewKind(card);
	const review = {
		reviewId: `${timestamp}-${Math.random().toString(36).slice(2, 11)}`,
		timestamp,
		interval,
		ease,
		reviewDuration,
		kind,
	};
	// Missing means Elastic, so older reviews need no migration
	if (active.id !== DEFAULT_SCHEDULER) review.scheduler = active.id;

	const reviewed = {
		...card,
		...state,
		reviews: [...(card.reviews || []), review],
		whenDue: outcome.whenDue ?? timestamp + interval,
		interval,
		reps: getReps(card) + 1,
		lapses: (card.lapses ?? 0) + (isLapse(ease, kind) ? 1 : 0),
		lastReviewed: timestamp,
	};
	Object.keys(state).forEach((field) => {
		if (state[field] === undefined) delete reviewed[field];
	});
	return reviewed;
}
