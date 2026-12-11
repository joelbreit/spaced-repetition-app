import { describe, expect, it } from 'vitest';
import { EASE, isValidGrade } from '../grades';
import { countLapses, MIN_INTERVAL } from '../cardCalculations';
import { nextInterval } from './elastic';
import {
	applyReview,
	DEFAULT_SCHEDULER,
	getScheduler,
	gradeIntervals,
	SCHEDULERS,
} from '.';
import { dayNumber, dayStart } from './days';

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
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

	it('counts Bad and Missed on a card in review as lapses', () => {
		[EASE.BAD, EASE.MISSED].forEach((ease) => {
			const after = applyReview(reviewedCard(DAY, DAY), ease, {
				timestamp: T0,
			});
			expect(after.lapses).toBe(1);
			expect(after.reviews.at(-1).kind).toBe('review');
		});
		const after = applyReview(reviewedCard(DAY, DAY), EASE.BAD, {
			timestamp: T0,
		});
		expect(after.interval).toBe(MIN_INTERVAL);
		// Still learning: not a lapse, as in Anki
		const learning = applyReview(reviewedCard(HOUR, HOUR), EASE.BAD, {
			timestamp: T0,
		});
		expect(learning.lapses).toBe(0);
	});

	it('records whether a review was learning, review or relearning', () => {
		const kinds = [];
		let card = { cardId: 'c1' };
		[
			[EASE.GOOD, 0],
			[EASE.GOOD, HOUR],
			[EASE.GOOD, 2 * DAY], // interval now over a day
			[EASE.BAD, 10 * DAY], // a lapse
			[EASE.GOOD, 11 * DAY],
		].forEach(([ease, at]) => {
			card = applyReview(card, ease, { timestamp: T0 + at });
			kinds.push(card.reviews.at(-1).kind);
		});
		expect(kinds).toEqual(['learn', 'learn', 'learn', 'review', 'relearn']);
		expect(card.lapses).toBe(1);
		// Worked out again from history alone, the count is the same
		const withoutKinds = card.reviews.map((r) => ({
			...r,
			kind: undefined,
		}));
		expect(countLapses({ reviews: withoutKinds })).toBe(1);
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

describe('isValidGrade', () => {
	it('takes Easy only from Anki, SM-2 or FSRS', () => {
		expect(isValidGrade({ ease: EASE.GOOD })).toBe(true);
		expect(isValidGrade({ ease: EASE.EASY, source: 'anki' })).toBe(true);
		expect(isValidGrade({ ease: EASE.EASY, scheduler: 'sm2' })).toBe(true);
		expect(isValidGrade({ ease: EASE.EASY, scheduler: 'fsrs' })).toBe(true);
		// 4 on a review made here under Elastic: Good, from before Good was 3
		expect(isValidGrade({ ease: EASE.EASY })).toBe(false);
		expect(isValidGrade({ ease: 0 })).toBe(false);
	});
});

describe('SM-2 alongside Elastic', () => {
	const SM2_DECK = { scheduler: 'sm2' };
	const NOON = T0 + 12 * HOUR;
	const MINUTE = 60 * SECOND;

	it('keeps the SM-2 ease current on Elastic decks, from review grades', () => {
		// Seeded from history on its first review: one Hard in review
		const card = {
			...reviewedCard(8 * DAY, 8 * DAY, NOON),
			reviews: [
				{
					reviewId: 'r0',
					timestamp: NOON - 20 * DAY,
					ease: 3,
					interval: 2 * DAY,
				},
				{
					reviewId: 'r1',
					timestamp: NOON - 8 * DAY,
					ease: 2,
					interval: 8 * DAY,
				},
			],
			reps: 2,
		};
		const hard = applyReview(card, EASE.EFFORTFUL, { timestamp: NOON });
		expect(hard.sm2).toEqual({ factor: 2.2 });
		const good = applyReview(hard, EASE.GOOD, {
			timestamp: NOON + 16 * DAY,
		});
		expect(good.sm2).toEqual({ factor: 2.2 });
		// Elastic sets the interval; SM-2 only keeps its ease
		expect(good.interval).toBe(2 * 16 * DAY);
		expect(good).not.toHaveProperty('steps');
		// Not in review yet: grades don't move the ease, as in Anki
		const learning = applyReview({ cardId: 'new' }, EASE.MISSED, {
			timestamp: NOON,
		});
		expect(learning.sm2).toEqual({ factor: 2.5 });
	});

	it('schedules SM-2 decks with SM-2, and says so on the review', () => {
		const card = applyReview({ cardId: 'c1' }, EASE.GOOD, {
			deck: SM2_DECK,
			timestamp: NOON,
		});
		expect(card).toMatchObject({
			steps: { at: 1 },
			sm2: { factor: 2.5 },
			reps: 1,
		});
		expect(card.interval).toBeGreaterThanOrEqual(10 * MINUTE);
		expect(card.interval).toBeLessThan(15 * MINUTE);
		expect(card.reviews[0]).toMatchObject({
			scheduler: 'sm2',
			kind: 'learn',
		});
		// Easy is a grade here
		const easy = applyReview(card, EASE.EASY, {
			deck: SM2_DECK,
			timestamp: NOON + 10 * MINUTE,
		});
		expect(isValidGrade(easy.reviews[1])).toBe(true);
		expect(easy).not.toHaveProperty('steps');
		expect(easy.whenDue).toBe(
			dayStart(dayNumber(NOON) + easy.interval / DAY)
		);
	});

	it('shows on the buttons what grading gives', () => {
		const card = applyReview({ cardId: 'c1' }, EASE.GOOD, {
			deck: SM2_DECK,
			timestamp: NOON,
		});
		const now = NOON + 2 * HOUR;
		const preview = gradeIntervals(
			card,
			SM2_DECK,
			[EASE.MISSED, EASE.GOOD, EASE.EASY],
			now
		);
		[EASE.MISSED, EASE.GOOD, EASE.EASY].forEach((ease) => {
			expect(
				applyReview(card, ease, { deck: SM2_DECK, timestamp: now })
					.interval
			).toBe(preview[ease]);
		});
	});

	it('switches Elastic → SM-2 → Elastic → SM-2 without losing anything', () => {
		// Elastic: Good on days 1, 2, 4 and 8, so 8 days, due on day 16
		let card = { cardId: 'c1' };
		[1, 2, 4, 8].forEach((day) => {
			card = applyReview(card, EASE.GOOD, {
				timestamp: NOON + day * DAY,
			});
		});
		expect(card).toMatchObject({ interval: 8 * DAY, sm2: { factor: 2.5 } });

		// SM-2, on the due day: a review card of 8 days, on time. Good gives
		// 8 × 2.5 = 20 days, give or take Anki's fuzz (18 to 22)
		card = applyReview(card, EASE.GOOD, {
			deck: SM2_DECK,
			timestamp: NOON + 16 * DAY,
		});
		expect(card.interval / DAY).toBeGreaterThanOrEqual(18);
		expect(card.interval / DAY).toBeLessThanOrEqual(22);
		expect(card.whenDue).toBe(
			dayStart(dayNumber(NOON + 16 * DAY) + card.interval / DAY)
		);
		const due = card.whenDue;

		// A lapse: relearning, ease down, counted
		card = applyReview(card, EASE.MISSED, {
			deck: SM2_DECK,
			timestamp: due,
		});
		expect(card).toMatchObject({
			steps: { at: 0, relearning: true, days: 1 },
			sm2: { factor: 2.3 },
			lapses: 1,
		});
		expect(card.reviews.at(-1).kind).toBe('review');

		// Back on Elastic: out of the steps, scheduled from the interval
		card = applyReview(card, EASE.GOOD, { timestamp: due + HOUR });
		expect(card).not.toHaveProperty('steps');
		expect(card.interval).toBe(2 * HOUR);
		expect(card.reviews.at(-1)).toMatchObject({ kind: 'relearn' });
		expect(card.reviews.at(-1)).not.toHaveProperty('scheduler');
		expect(card.sm2).toEqual({ factor: 2.3 });

		// And SM-2 again: under a day after graduating, so relearning; Good
		// finishes the one step and it's back in review at a day
		card = applyReview(card, EASE.GOOD, {
			deck: SM2_DECK,
			timestamp: due + 3 * HOUR,
		});
		expect(card).not.toHaveProperty('steps');
		expect(card.interval).toBe(DAY);
		expect(card.reviews.at(-1)).toMatchObject({
			kind: 'relearn',
			scheduler: 'sm2',
		});
		expect(card).toMatchObject({
			reps: 8,
			lapses: 1,
			sm2: { factor: 2.3 },
		});
	});
});
