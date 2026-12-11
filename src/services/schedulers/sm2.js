// SM-2, as Anki schedules cards with FSRS off (Anki 26.11:
// rslib/src/scheduler/states/{learning,review,relearning,steps,fuzz}.rs).
// sm2.test.js checks it against Anki's own answers (fixtures/sm2.py).
//
// A card is in one of four phases:
//
//   new          never reviewed
//   learning     in its learning steps: card.steps = { at }
//   review       graduated: its interval is whole days, due at a day's start
//   relearning   in its relearning steps after a lapse:
//                card.steps = { at, relearning: true, days }, where days is
//                the interval it goes back to review with
//
// Its ease is card.sm2.factor (Anki's factor / 1000). The grades are Anki's
// buttons: Bad and Missed are Again, Effortful Hard, Good Good, Easy Easy.
//
// Anki works in 32-bit floats; `f` does the same, so intervals round as
// Anki's do when they're close to a half.

import {
	getInterval,
	getLastReviewed,
	getReps,
	hasGraduated,
	isReviewed,
	REVIEW_KIND,
	reviewKind,
	reviewsWithKinds,
} from '../cardCalculations';
import { EASE } from '../grades';
import { DAY, DEFAULT_DAY_START_HOUR, dayNumber, dayStart } from './days';

const SECOND = 1000;
const DAY_SECS = 24 * 60 * 60;

// Anki's default deck options. Steps are in ms, the rest in days or ratios
// (docs/Data.md, v11 presets)
export const SM2_DEFAULTS = {
	learnSteps: [60 * SECOND, 600 * SECOND],
	relearnSteps: [600 * SECOND],
	graduatingInterval: 1,
	easyInterval: 4,
	startingEase: 2.5,
	hardMultiplier: 1.2,
	easyBonus: 1.3,
	intervalModifier: 1,
	maxInterval: 36500,
	lapseMultiplier: 0,
	minimumLapseInterval: 1,
};

export const MIN_EASE = 1.3;
const EASE_CHANGE = { again: -0.2, hard: -0.15, good: 0, easy: 0.15 };

export const PHASE = {
	NEW: 'new',
	LEARNING: 'learning',
	REVIEW: 'review',
	RELEARNING: 'relearning',
};

const KIND_OF_PHASE = {
	[PHASE.NEW]: REVIEW_KIND.LEARN,
	[PHASE.LEARNING]: REVIEW_KIND.LEARN,
	[PHASE.REVIEW]: REVIEW_KIND.REVIEW,
	[PHASE.RELEARNING]: REVIEW_KIND.RELEARN,
};

const f = Math.fround;
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/** The Anki button a grade is: again, hard, good or easy. */
export function button(ease) {
	if (ease === EASE.BAD || ease === EASE.MISSED) return 'again';
	if (ease === EASE.EFFORTFUL) return 'hard';
	if (ease === EASE.EASY) return 'easy';
	return 'good';
}

// Ease as Anki keeps it: in thousandths
const roundEase = (factor) => Math.round(f(factor) * 1000) / 1000;

function changeEase(factor, answer) {
	const changed = f(f(factor) + f(EASE_CHANGE[answer]));
	// Easy has no ceiling; the others don't go below the minimum
	return roundEase(answer === 'easy' ? changed : Math.max(changed, MIN_EASE));
}

// ============================================
// Learning and relearning steps, in seconds (steps.rs)
// ============================================

const stepSecs = (steps) => steps.map((ms) => Math.floor(ms / SECOND));
const stepIndex = (steps, at) => clamp(at, 0, steps.length - 1);

// A step over a day is rounded to whole days
const roundInDays = (secs) =>
	secs > DAY_SECS ? Math.round(f(secs / DAY_SECS)) * DAY_SECS : secs;

// Hard repeats the step; on the first step, it waits halfway to the second
// (or 1.5 times the step, at most a day longer, if there's only one)
function hardDelay(steps, at) {
	if (steps.length === 0) return null;
	const i = stepIndex(steps, at);
	if (i > 0) return steps[i];
	const [first, second] = steps;
	if (second !== undefined)
		return roundInDays(Math.floor((first + second) / 2));
	return roundInDays(Math.min(Math.floor((first * 3) / 2), first + DAY_SECS));
}

function goodDelay(steps, at) {
	if (steps.length === 0) return null;
	return steps[stepIndex(steps, at) + 1] ?? null;
}

// ============================================
// Fuzz (fuzz.rs): a review interval of 2.5 days or more moves by up to a
// day plus 15% of its days from 2.5 to 7, 10% from 7 to 20 and 5% beyond,
// so cards learned together spread out. `fuzz` is a number in [0, 1) that
// picks where in that range (fuzzFactor), or null for none.
// ============================================

const FUZZ_RANGES = [
	{ start: 2.5, end: 7, factor: 0.15 },
	{ start: 7, end: 20, factor: 0.1 },
	{ start: 20, end: Infinity, factor: 0.05 },
];

function fuzzDelta(interval) {
	if (interval < 2.5) return 0;
	return FUZZ_RANGES.reduce(
		(delta, { start, end, factor }) =>
			delta + factor * Math.max(Math.min(interval, end) - start, 0),
		1
	);
}

/** The days a fuzzed interval can land on, from lowest to highest. */
export function fuzzBounds(interval, minimum, maximum) {
	const min = Math.min(minimum, maximum);
	const ivl = clamp(interval, min, maximum);
	const delta = fuzzDelta(ivl);
	const lower = clamp(Math.round(ivl - delta), min, maximum);
	let upper = clamp(Math.round(ivl + delta), min, maximum);
	if (upper === lower && upper > 2 && upper < maximum) upper = lower + 1;
	return [lower, upper];
}

function withFuzz(interval, minimum, maximum, fuzz) {
	if (fuzz == null) return clamp(Math.round(interval), minimum, maximum);
	const [lower, upper] = fuzzBounds(interval, minimum, maximum);
	return Math.floor(lower + fuzz * (1 + upper - lower));
}

/**
 * A number in [0, 1) fixed by the card and how often it's been reviewed (as
 * Anki seeds fuzz with the card's id and reps), so the interval shown on a
 * button is the one that button gives.
 */
export function fuzzFactor(card) {
	let hash = 2166136261;
	for (const char of `${card.cardId}:${getReps(card)}`) {
		hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
	}
	return (hash >>> 0) / 2 ** 32;
}

// A step in seconds waits up to a quarter longer, at most 5 minutes
function learningFuzz(secs, fuzz) {
	if (fuzz == null) return secs;
	const upper = secs + Math.floor(Math.min(secs * 0.25, 300));
	return upper <= secs ? secs : secs + Math.floor(fuzz * (upper - secs));
}

// ============================================
// Next states (learning.rs, review.rs, relearning.rs)
//
// A state is one of:
//   { phase: 'new' }
//   { phase: 'learning', at }
//   { phase: 'review', scheduledDays, elapsedDays, factor }
//   { phase: 'relearning', at, days, factor }
// and a next state one of:
//   { phase: 'learning', at, secs }
//   { phase: 'review', days, factor }
//   { phase: 'relearning', at, secs, days, factor }
// ============================================

function intervalLimits(minimum, options) {
	const maximum = Math.max(options.maxInterval, 1);
	return [clamp(minimum, 1, maximum), maximum];
}

function graduate(days, options, fuzz, minimum = 1) {
	const [min, max] = intervalLimits(minimum, options);
	return {
		phase: PHASE.REVIEW,
		days: withFuzz(days, min, max, fuzz),
		factor: roundEase(options.startingEase),
	};
}

function learningStates(at, options, fuzz) {
	const steps = stepSecs(options.learnSteps);
	const graduated = () =>
		graduate(
			Math.max(Math.round(options.graduatingInterval), 1),
			options,
			fuzz
		);
	const step = (stepAt, secs) => ({
		phase: PHASE.LEARNING,
		at: stepAt,
		secs,
	});

	const hard = hardDelay(steps, at);
	const good = goodDelay(steps, at);
	return {
		again: steps.length ? step(0, steps[0]) : graduated(),
		hard: hard !== null ? step(at, hard) : graduated(),
		good:
			good !== null ? step(stepIndex(steps, at) + 1, good) : graduated(),
		easy: graduate(options.easyInterval, options, fuzz),
	};
}

// The interval after a lapse: the old one times the lapse multiplier
function lapseDays(scheduledDays, options, fuzz) {
	const [min, max] = intervalLimits(options.minimumLapseInterval, options);
	const days = withFuzz(
		f(f(Math.max(scheduledDays, 1)) * f(options.lapseMultiplier)),
		min,
		max,
		fuzz
	);
	return Math.max(days, 1);
}

function reviewIntervals(state, options, fuzz) {
	const { scheduledDays, elapsedDays } = state;
	const ease = f(state.factor);
	const hardFactor = f(options.hardMultiplier);
	const easyBonus = f(options.easyBonus);
	const constrain = (interval, minimum, useFuzz) => {
		const ivl = f(interval * f(options.intervalModifier));
		const [min, max] = intervalLimits(minimum, options);
		return useFuzz
			? withFuzz(ivl, min, max, fuzz)
			: clamp(Math.round(ivl), min, max);
	};

	const scheduled = f(Math.max(scheduledDays, 1));
	if (elapsedDays < scheduledDays) {
		// Reviewed early: by the time that passed, but not below the old
		// interval (half of it for Hard), and with half the easy bonus
		const elapsed = f(elapsedDays);
		const hard = constrain(
			Math.max(f(elapsed * hardFactor), f(scheduled * f(hardFactor / 2))),
			0,
			false
		);
		const good = constrain(
			Math.max(f(elapsed * ease), scheduled),
			0,
			false
		);
		const reducedBonus = f(easyBonus - f(f(easyBonus - 1) / 2));
		const easy = constrain(
			f(Math.max(f(elapsed * ease), scheduled) * reducedBonus),
			0,
			false
		);
		return { hard, good, easy };
	}

	// On time or late: lateness counts half for Good, all of it for Easy
	const daysLate = f(Math.max(elapsedDays - scheduledDays, 0));
	const hard = constrain(
		f(scheduled * hardFactor),
		hardFactor <= 1 ? 0 : scheduledDays + 1,
		true
	);
	const good = constrain(
		f(f(scheduled + f(daysLate / 2)) * ease),
		hardFactor <= 1 ? scheduledDays + 1 : hard + 1,
		true
	);
	const easy = constrain(
		f(f(f(scheduled + daysLate) * ease) * easyBonus),
		good + 1,
		true
	);
	return { hard, good, easy };
}

function reviewStates(state, options, fuzz) {
	const relearnSteps = stepSecs(options.relearnSteps);
	const days = lapseDays(state.scheduledDays, options, fuzz);
	const againFactor = changeEase(state.factor, 'again');
	const intervals = reviewIntervals(state, options, fuzz);
	const review = (answer) => ({
		phase: PHASE.REVIEW,
		days: intervals[answer],
		factor: changeEase(state.factor, answer),
	});
	return {
		again: relearnSteps.length
			? {
					phase: PHASE.RELEARNING,
					at: 0,
					secs: relearnSteps[0],
					days,
					factor: againFactor,
				}
			: { phase: PHASE.REVIEW, days, factor: againFactor },
		hard: review('hard'),
		good: review('good'),
		easy: review('easy'),
	};
}

function relearningStates(state, options, fuzz) {
	const steps = stepSecs(options.relearnSteps);
	const { at, days, factor } = state;
	const back = { phase: PHASE.REVIEW, days, factor };
	const step = (stepAt, secs, stepDays = days) => ({
		phase: PHASE.RELEARNING,
		at: stepAt,
		secs,
		days: stepDays,
		factor,
	});

	const hard = hardDelay(steps, at);
	const good = goodDelay(steps, at);
	return {
		again: steps.length
			? step(0, steps[0], lapseDays(days, options, fuzz))
			: back,
		hard: hard !== null ? step(at, hard) : back,
		good: good !== null ? step(stepIndex(steps, at) + 1, good) : back,
		easy: { phase: PHASE.REVIEW, days: days + 1, factor },
	};
}

/**
 * What each button would do to a card in this state.
 * @param {Object} state - see above
 * @param {Object} [options] - deck options (SM2_DEFAULTS)
 * @param {number|null} [fuzz] - from fuzzFactor, or null for none
 * @returns {{ again, hard, good, easy }} next states
 */
export function nextStates(state, options = SM2_DEFAULTS, fuzz = null) {
	switch (state.phase) {
		case PHASE.NEW:
			return learningStates(0, options, fuzz);
		case PHASE.LEARNING:
			return learningStates(state.at, options, fuzz);
		case PHASE.RELEARNING:
			return relearningStates(state, options, fuzz);
		default:
			return reviewStates(state, options, fuzz);
	}
}

// ============================================
// The app's cards
// ============================================

/**
 * The ease a card without one starts with: the starting ease, changed by
 * each grade it got in review as Anki would have (only grades count, so
 * this is exact for a card always reviewed under SM-2).
 */
export function seedEase(card, options = SM2_DEFAULTS) {
	return reviewsWithKinds(card)
		.filter((review) => review.kind === REVIEW_KIND.REVIEW)
		.reduce(
			(factor, review) => changeEase(factor, button(review.ease)),
			roundEase(options.startingEase)
		);
}

// The card's ease now: its own, or seeded from its history
const easeOf = (card, options) =>
	card.sm2?.factor >= MIN_EASE ? card.sm2.factor : seedEase(card, options);

/**
 * Where a card is in SM-2's terms. A card that hasn't been under SM-2 (no
 * `steps`) is placed by its interval: a day or more is a review card; under
 * a day, it's at the step its interval has reached, relearning if it had
 * graduated before.
 */
export function cardState(
	card,
	{
		now = Date.now(),
		dayStartHour = DEFAULT_DAY_START_HOUR,
		options = SM2_DEFAULTS,
	} = {}
) {
	const factor = easeOf(card, options);
	const relearning = (at, days) => ({
		phase: PHASE.RELEARNING,
		at,
		days: days ?? options.minimumLapseInterval,
		factor,
	});

	if (card.steps) {
		const at = card.steps.at ?? 0;
		return card.steps.relearning
			? relearning(at, card.steps.days)
			: { phase: PHASE.LEARNING, at };
	}
	if (!isReviewed(card)) return { phase: PHASE.NEW };

	const interval = getInterval(card);
	if (interval < DAY) {
		const graduated = hasGraduated(card);
		const steps = graduated ? options.relearnSteps : options.learnSteps;
		const at = Math.max(
			steps.findLastIndex((ms) => ms <= interval),
			0
		);
		if (!graduated) return { phase: PHASE.LEARNING, at };
		// With no relearning steps, it's straight back in review
		if (steps.length) return relearning(at);
	}

	const scheduledDays = Math.max(Math.round(interval / DAY), 1);
	const whenDue = card.whenDue ?? getLastReviewed(card) + interval;
	const daysUntilDue =
		dayNumber(whenDue, dayStartHour) - dayNumber(now, dayStartHour);
	return {
		phase: PHASE.REVIEW,
		scheduledDays,
		elapsedDays: Math.max(scheduledDays - daysUntilDue, 0),
		factor,
	};
}

// When a next state is due. A review card is due at the start of its day;
// a step at its exact time, unless it reaches past the next day's start,
// when it's due at the start of a day too
function timing(next, { now, dayStartHour, fuzz }) {
	const today = dayNumber(now, dayStartHour);
	const inDays = (days) => ({
		interval: days * DAY,
		whenDue: dayStart(today + days, dayStartHour),
	});
	if (next.phase === PHASE.REVIEW) return inDays(next.days);

	const untilNextDay = Math.floor(
		(dayStart(today + 1, dayStartHour) - now) / SECOND
	);
	if (next.secs >= untilNextDay) {
		return inDays(Math.floor((next.secs - untilNextDay) / DAY_SECS) + 1);
	}
	const secs = learningFuzz(next.secs, fuzz);
	return { interval: secs * SECOND, whenDue: now + secs * SECOND };
}

function stepsOf(next) {
	if (next.phase === PHASE.LEARNING) return { at: next.at };
	if (next.phase === PHASE.RELEARNING) {
		return { at: next.at, relearning: true, days: next.days };
	}
	return undefined;
}

export default {
	id: 'sm2',
	label: 'SM-2',
	description:
		"Anki's classic: learning steps, then whole-day intervals that grow by each card's ease.",
	// Anki's buttons: Again, Hard, Good, Easy
	grades: [EASE.MISSED, EASE.EFFORTFUL, EASE.GOOD, EASE.EASY],
	/**
	 * @param {Object} ctx - { now, active, dayStartHour?, options?, fuzz?
	 *   (default true) }
	 */
	review(
		card,
		ease,
		{
			now,
			active = true,
			dayStartHour = DEFAULT_DAY_START_HOUR,
			options = SM2_DEFAULTS,
			fuzz = true,
		}
	) {
		// Under another scheduler, the ease follows the grades a card gets
		// in review, as it would have under SM-2, so it's ready for a switch
		if (!active) {
			const factor = easeOf(card, options);
			return {
				state: {
					sm2: {
						factor:
							reviewKind(card) === REVIEW_KIND.REVIEW
								? changeEase(factor, button(ease))
								: factor,
					},
				},
			};
		}

		const state = cardState(card, { now, dayStartHour, options });
		const seed = fuzz ? fuzzFactor(card) : null;
		const next = nextStates(state, options, seed)[button(ease)];
		const factor =
			next.factor ??
			state.factor ??
			card.sm2?.factor ??
			roundEase(options.startingEase);
		return {
			...timing(next, { now, dayStartHour, fuzz: seed }),
			kind: KIND_OF_PHASE[state.phase],
			state: { sm2: { factor }, steps: stepsOf(next) },
		};
	},
};
