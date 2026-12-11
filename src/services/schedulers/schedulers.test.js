import { describe, expect, it } from 'vitest';
import { EASE } from '../grades';
import { MIN_INTERVAL } from '../cardCalculations';
import { nextInterval } from './elastic';
import {
	applyReview,
	DEFAULT_SCHEDULER,
	getScheduler,
	gradeIntervals,
	SCHEDULERS,
} from '.';

const SECOND = 1000;
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 1);

// A card last reviewed `ago` ms before `now`, with this interval
const reviewedCard = (interval, ago, now = T0) => ({
	cardId: 'c1',
	interval,
	lastReviewed: now - ago,
	reps: 1,
	lapses: 0,
	whenDue: now - ago + interval,
	reviews: [{ reviewId: 'r1', timestamp: now - ago, interval, ease: 3 }],
});

describe('Elastic', () => {
	it('starts a new card at the minimum interval, doubled for Good', () => {
		const card = { cardId: 'new' };
		expect(nextInterval(EASE.BAD, card, T0)).toBe(MIN_INTERVAL);
		expect(nextInterval(EASE.MISSED, card, T0)).toBe(MIN_INTERVAL);
		expect(nextInterval(EASE.EFFORTFUL, card, T0)).toBe(MIN_INTERVAL);
		expect(nextInterval(EASE.GOOD, card, T0)).toBe(20 * SECOND);
	});

	it('resets on Bad whatever the interval', () => {
		expect(
			nextInterval(EASE.BAD, reviewedCard(30 * DAY, 30 * DAY), T0)
		).toBe(MIN_INTERVAL);
	});

	it('halves the shorter of interval and time since review on Missed', () => {
		expect(
			nextInterval(EASE.MISSED, reviewedCard(8 * DAY, 8 * DAY), T0)
		).toBe(4 * DAY);
		// Reviewed early: halves the time that actually passed
		expect(
			nextInterval(EASE.MISSED, reviewedCard(8 * DAY, 2 * DAY), T0)
		).toBe(1 * DAY);
	});

	it('keeps the interval on Effortful', () => {
		expect(
			nextInterval(EASE.EFFORTFUL, reviewedCard(8 * DAY, 20 * DAY), T0)
		).toBe(8 * DAY);
	});

	it('doubles the longer of interval and time since review on Good', () => {
		expect(
			nextInterval(EASE.GOOD, reviewedCard(8 * DAY, 8 * DAY), T0)
		).toBe(16 * DAY);
		// Overdue: doubles the time that passed
		expect(
			nextInterval(EASE.GOOD, reviewedCard(8 * DAY, 10 * DAY), T0)
		).toBe(20 * DAY);
	});

	it('grows by twice the elapsed time on an early Good', () => {
		expect(
			nextInterval(EASE.GOOD, reviewedCard(8 * DAY, 2 * DAY), T0)
		).toBe(12 * DAY);
	});

	it('uses an active catch-up reschedule as the interval', () => {
		const card = {
			...reviewedCard(8 * DAY, 8 * DAY),
			reschedules: [{ timestamp: T0 - DAY, interval: 4 * DAY }],
		};
		expect(nextInterval(EASE.EFFORTFUL, card, T0)).toBe(4 * DAY);
	});
});

describe('getScheduler', () => {
	it('uses Elastic for decks without a scheduler or an unknown one', () => {
		expect(DEFAULT_SCHEDULER).toBe('elastic');
		expect(getScheduler(undefined).id).toBe('elastic');
		expect(getScheduler({}).id).toBe('elastic');
		expect(getScheduler({ scheduler: 'nope' }).id).toBe('elastic');
		expect(getScheduler({ scheduler: 'elastic' })).toBe(SCHEDULERS.elastic);
	});
});

describe('applyReview', () => {
	it('records the review and sets the shared scheduling state', () => {
		const card = reviewedCard(8 * DAY, 8 * DAY);
		const after = applyReview(card, EASE.GOOD, {
			deck: {},
			timestamp: T0,
			reviewDuration: 5 * SECOND,
		});
		expect(after.interval).toBe(16 * DAY);
		expect(after.whenDue).toBe(T0 + 16 * DAY);
		expect(after.lastReviewed).toBe(T0);
		expect(after.reps).toBe(2);
		expect(after.lapses).toBe(0);
		expect(after.reviews).toHaveLength(2);
		const review = after.reviews[1];
		expect(review).toMatchObject({
			timestamp: T0,
			interval: 16 * DAY,
			ease: EASE.GOOD,
			reviewDuration: 5 * SECOND,
		});
		// Elastic reviews don't name their scheduler: missing means Elastic
		expect(review).not.toHaveProperty('scheduler');
	});

	it('counts Bad as a lapse', () => {
		const after = applyReview(reviewedCard(DAY, DAY), EASE.BAD, {
			timestamp: T0,
		});
		expect(after.lapses).toBe(1);
		expect(after.interval).toBe(MIN_INTERVAL);
	});

	it('follows the four-review example: Good on days 1, 2, 4 and 8', () => {
		let card = { cardId: 'c1' };
		[1, 2, 4, 8].forEach((day) => {
			card = applyReview(card, EASE.GOOD, { timestamp: T0 + day * DAY });
		});
		expect(card.interval).toBe(8 * DAY);
		expect(card.whenDue).toBe(T0 + 16 * DAY);
		expect(card.reps).toBe(4);
	});

	it("doesn't change the card it was given", () => {
		const card = reviewedCard(8 * DAY, 8 * DAY);
		const before = JSON.stringify(card);
		applyReview(card, EASE.MISSED, { timestamp: T0 });
		expect(JSON.stringify(card)).toBe(before);
	});
});

describe('gradeIntervals', () => {
	it("gives each grade's interval from the deck's scheduler", () => {
		const card = reviewedCard(8 * DAY, 8 * DAY);
		expect(
			gradeIntervals(
				card,
				{},
				[EASE.BAD, EASE.MISSED, EASE.EFFORTFUL, EASE.GOOD],
				T0
			)
		).toEqual({
			[EASE.BAD]: MIN_INTERVAL,
			[EASE.MISSED]: 4 * DAY,
			[EASE.EFFORTFUL]: 8 * DAY,
			[EASE.GOOD]: 16 * DAY,
		});
	});
});
