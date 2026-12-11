import { readFileSync } from 'node:fs';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { EASE } from '../grades';
import { DAY, dayNumber, dayStart } from './days';
import sm2, {
	button,
	cardState,
	fuzzBounds,
	fuzzFactor,
	nextStates,
	seedEase,
	SM2_DEFAULTS,
} from './sm2';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
// Noon, so a day's start (4am) is behind and the next 16 hours ahead
const NOW = Date.UTC(2026, 0, 10, 12);
const TODAY = dayNumber(NOW);

const anki = JSON.parse(
	readFileSync(new URL('./fixtures/sm2.json', import.meta.url))
);

describe('SM-2 next states, against Anki', () => {
	it.each(anki.cases.map((c) => [c.name, c]))('%s', (_name, c) => {
		expect(nextStates(c.state, anki.options[c.options], null)).toEqual(
			c.next
		);
	});

	it('uses the same default options as Anki', () => {
		expect(anki.options.default).toEqual(SM2_DEFAULTS);
	});
});

describe('days', () => {
	it('start at 4am: 1am still counts as the day before', () => {
		expect(dayNumber(Date.UTC(2026, 0, 10, 4))).toBe(TODAY);
		expect(dayNumber(Date.UTC(2026, 0, 11, 1))).toBe(TODAY);
		expect(dayNumber(Date.UTC(2026, 0, 11, 4))).toBe(TODAY + 1);
		expect(dayStart(TODAY + 1)).toBe(Date.UTC(2026, 0, 11, 4));
	});

	it('follow local time, across a change to summer time', () => {
		const tz = process.env.TZ;
		process.env.TZ = 'America/New_York';
		try {
			// Clocks went forward at 2am on 8 March 2026, so the day from 4am
			// on the 7th is 23 hours long
			const march7 = dayNumber(new Date(2026, 2, 7, 12).getTime());
			expect(dayStart(march7 + 1) - dayStart(march7)).toBe(23 * HOUR);
			expect(new Date(dayStart(march7 + 1)).getHours()).toBe(4);
			expect(dayNumber(new Date(2026, 2, 8, 3).getTime())).toBe(march7);
		} finally {
			process.env.TZ = tz;
		}
	});
});

describe('SM-2 on cards', () => {
	const review = (card, ease, ctx = {}) =>
		sm2.review(card, ease, { now: NOW, fuzz: false, ...ctx });

	// The card as applyReview leaves it after this outcome
	const after = (card, outcome, now = NOW) => ({
		...card,
		...outcome.state,
		interval: outcome.interval,
		whenDue: outcome.whenDue,
		lastReviewed: now,
		reps: (card.reps ?? 0) + 1,
		reviews: [
			...(card.reviews ?? []),
			{ timestamp: now, interval: outcome.interval, ease: 3 },
		],
	});

	it('maps grades to buttons', () => {
		expect(
			[EASE.BAD, EASE.MISSED, EASE.EFFORTFUL, EASE.GOOD, EASE.EASY].map(
				button
			)
		).toEqual(['again', 'again', 'hard', 'good', 'easy']);
	});

	it('takes a new card through its steps to review, due at 4am', () => {
		const card = { cardId: 'c1' };
		const first = review(card, EASE.GOOD);
		expect(first).toMatchObject({
			interval: 10 * MINUTE,
			whenDue: NOW + 10 * MINUTE,
			kind: 'learn',
			state: { steps: { at: 1 }, sm2: { factor: 2.5 } },
		});
		const second = review(after(card, first), EASE.GOOD);
		expect(second).toMatchObject({
			interval: DAY,
			whenDue: dayStart(TODAY + 1),
			kind: 'learn',
			state: { steps: undefined, sm2: { factor: 2.5 } },
		});
	});

	it('makes a step that reaches past the next day start a whole day', () => {
		const options = { ...SM2_DEFAULTS, learnSteps: [MINUTE, 20 * HOUR] };
		const outcome = review({ cardId: 'c1' }, EASE.GOOD, { options });
		expect(outcome.whenDue).toBe(dayStart(TODAY + 1));
		expect(outcome.state.steps).toEqual({ at: 1 });
	});

	it('reviews a card by its interval and how late it is', () => {
		const card = {
			cardId: 'c1',
			reps: 3,
			interval: 10 * DAY,
			lastReviewed: dayStart(TODAY - 14),
			whenDue: dayStart(TODAY - 4),
			sm2: { factor: 2.5 },
		};
		expect(cardState(card, { now: NOW })).toEqual({
			phase: 'review',
			scheduledDays: 10,
			elapsedDays: 14,
			factor: 2.5,
		});
		// As Anki: (10 + 4/2) * 2.5
		expect(review(card, EASE.GOOD)).toMatchObject({
			interval: 30 * DAY,
			whenDue: dayStart(TODAY + 30),
			kind: 'review',
		});
		// A lapse: relearning for 10 minutes, then back at 1 day
		expect(review(card, EASE.MISSED)).toMatchObject({
			interval: 10 * MINUTE,
			kind: 'review',
			state: {
				steps: { at: 0, relearning: true, days: 1 },
				sm2: { factor: 2.3 },
			},
		});
	});

	it('places an Elastic card by its interval, with an ease from its grades', () => {
		const reviews = [
			{ timestamp: NOW - 30 * DAY, ease: 3, interval: 2 * DAY },
			{ timestamp: NOW - 28 * DAY, ease: 2, interval: 2 * DAY },
			{ timestamp: NOW - 26 * DAY, ease: 1, interval: 5 * MINUTE },
		];
		const card = {
			cardId: 'c1',
			reps: 3,
			reviews,
			interval: 5 * MINUTE,
			lastReviewed: NOW - 26 * DAY,
		};
		// Hard and Again in review: 2.5 - 0.15 - 0.2
		expect(seedEase(card)).toBe(2.15);
		// Graduated, now under a day: relearning, at the first step
		expect(cardState(card, { now: NOW })).toEqual({
			phase: 'relearning',
			at: 0,
			days: 1,
			factor: 2.15,
		});
		// Never graduated: learning, at the last step its interval reached
		expect(
			cardState(
				{
					cardId: 'c2',
					reps: 1,
					interval: 3 * HOUR,
					lastReviewed: NOW,
					reviews: [{ timestamp: NOW, ease: 3, interval: 3 * HOUR }],
				},
				{ now: NOW }
			)
		).toEqual({ phase: 'learning', at: 1 });
	});

	it('fuzzes as Anki does: within its range, the same for the same card', () => {
		const card = {
			cardId: 'c1',
			reps: 3,
			interval: 10 * DAY,
			lastReviewed: dayStart(TODAY - 10),
			whenDue: dayStart(TODAY),
			sm2: { factor: 2.5 },
		};
		const fuzzed = review(card, EASE.GOOD, { fuzz: true });
		const days = fuzzed.interval / DAY;
		const [lower, upper] = fuzzBounds(25, 11, 36500);
		expect(days).toBeGreaterThanOrEqual(lower);
		expect(days).toBeLessThanOrEqual(upper);
		expect(review(card, EASE.GOOD, { fuzz: true })).toEqual(fuzzed);
		// Anki's range for 25 days: 1 + 15% of 4.5 + 10% of 13 + 5% of 5
		// = 3.2 days either side
		expect([lower, upper]).toEqual([22, 28]);
		// Spread over the range across cards
		const spread = new Set(
			Array.from({ length: 50 }, (_, i) =>
				Math.floor(fuzzFactor({ cardId: `c${i}`, reps: 3 }) * 5)
			)
		);
		expect(spread.size).toBe(5);
	});
});
