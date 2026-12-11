// Schedulers decide when a card comes back. Each deck picks one with
// `deck.scheduler` (docs/Data.md, v11); a deck without one, or with one this
// version doesn't know, uses Elastic.
//
// A scheduler is { id, label, review(card, ease, ctx) }, where ctx is
// { now } and review returns:
//
//   interval   ms until the card is due again
//   whenDue    optional: when it's due, if not now + interval (e.g. at the
//              start of a day)
//   state      optional: the scheduler's own fields for the card, such as
//              { sm2: { factor } }; written to the card
//   kind       optional: the review's kind ('learn' | 'review' | 'relearn'),
//              if the scheduler knows better than the card's interval
//
// Every scheduler reviews every card, whichever one the deck uses: each keeps
// its own state up to date, so switching a deck's scheduler loses nothing.
// Only the deck's own scheduler sets the interval and due date.

import { getReps, isLapse, reviewKind } from '../cardCalculations';
import elastic from './elastic';

export const SCHEDULERS = {
	[elastic.id]: elastic,
};

export const DEFAULT_SCHEDULER = elastic.id;

export function getScheduler(deck) {
	return SCHEDULERS[deck?.scheduler] ?? SCHEDULERS[DEFAULT_SCHEDULER];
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
			scheduler.review(card, ease, { now }).interval,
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
	const ctx = { now: timestamp };
	const active = getScheduler(deck);

	let outcome;
	const state = {};
	Object.values(SCHEDULERS).forEach((scheduler) => {
		const result = scheduler.review(card, ease, ctx);
		Object.assign(state, result.state);
		if (scheduler === active) outcome = result;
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

	return {
		...card,
		...state,
		reviews: [...(card.reviews || []), review],
		whenDue: outcome.whenDue ?? timestamp + interval,
		interval,
		reps: getReps(card) + 1,
		lapses: (card.lapses ?? 0) + (isLapse(ease, kind) ? 1 : 0),
		lastReviewed: timestamp,
	};
}
