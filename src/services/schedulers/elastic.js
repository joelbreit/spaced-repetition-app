// Elastic: the app's own algorithm. Each grade scales the card's interval,
// measured against the time that actually passed since its last review:
//
//   Bad (-1)        start over at the minimum interval
//   Missed (1)      0.5x the shorter of interval and time since review
//   Effortful (2)   keep the interval
//   Good (3)        2x the longer of interval and time since review
//
// It keeps no state of its own: the card's shared `interval` and
// `lastReviewed` are all it reads. It has no learning steps, so as a deck's
// scheduler it takes a card out of any it was in under SM-2 or FSRS.

import { EASE, EASES } from '../grades';
import {
	getInterval,
	getLastReviewed,
	MIN_INTERVAL,
} from '../cardCalculations';

export function nextInterval(ease, card, now = Date.now()) {
	if (ease === EASE.BAD) return MIN_INTERVAL;

	const lastReviewed = getLastReviewed(card);
	const timeSinceLastReview = lastReviewed
		? now - lastReviewed
		: MIN_INTERVAL;
	const previousInterval = getInterval(card);

	if (ease === EASE.MISSED) {
		return Math.max(
			Math.min(previousInterval, timeSinceLastReview) * 0.5,
			MIN_INTERVAL
		);
	}

	if (ease === EASE.EFFORTFUL) {
		return Math.max(previousInterval, MIN_INTERVAL);
	}

	// Easy only comes from Anki; here it counts as Good
	if (ease === EASE.GOOD || ease === EASE.EASY) {
		// Reviewed early: grow from the interval by twice the time that
		// passed, so early reviews don't make the due date explode
		if (timeSinceLastReview < previousInterval) {
			return previousInterval + 2 * timeSinceLastReview;
		}
		return Math.max(
			Math.max(previousInterval, timeSinceLastReview) * 2,
			MIN_INTERVAL
		);
	}

	return MIN_INTERVAL;
}

export default {
	id: 'elastic',
	label: 'Elastic',
	description:
		"The app's own: each grade scales the interval, measured against the time that actually passed.",
	grades: EASES,
	review: (card, ease, { now, active }) =>
		active
			? {
					interval: nextInterval(ease, card, now),
					state: { steps: undefined },
				}
			: {},
};
