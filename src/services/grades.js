// The review grades. Each review stores its grade as `ease`, a number
// meaning what it means in Anki's review log: Missed is 1 (Anki's Again),
// Effortful 2 (Hard), Good 3 (Good) and Easy 4 (Easy). Bad, which starts a
// card over, has no Anki counterpart and is -1. Easy has no button here: it
// only comes from reviews made in Anki (`source: 'anki'`).
// The labels can change without touching saved data.
export const EASE = {
	BAD: -1,
	MISSED: 1,
	EFFORTFUL: 2,
	GOOD: 3,
	EASY: 4,
};

// The buttons, in order
export const EASES = [EASE.BAD, EASE.MISSED, EASE.EFFORTFUL, EASE.GOOD];

// Every grade a review can have
export const ALL_EASES = [...EASES, EASE.EASY];

export const EASE_LABELS = {
	[EASE.BAD]: 'Bad',
	[EASE.MISSED]: 'Missed',
	[EASE.EFFORTFUL]: 'Effortful',
	[EASE.GOOD]: 'Good',
	[EASE.EASY]: 'Easy',
};

export const REVIEW_SOURCE_ANKI = 'anki';

/**
 * Whether a review's grade is valid: one of the buttons', or Easy on a
 * review made in Anki. (Data from before Good was 3 has 4 for Good, on
 * reviews made here, so it isn't mistaken for Easy.)
 */
export const isValidGrade = (review) =>
	EASES.includes(review?.ease) ||
	(review?.ease === EASE.EASY && review.source === REVIEW_SOURCE_ANKI);

/**
 * Whether any review lacks a valid `ease`, such as data saved before grades
 * were numbers (a string `result`) or before Good was 3 (an `ease` of 4).
 * Such data isn't loaded.
 * @param {Object} appData - App data with reviews on its cards
 * @returns {boolean}
 */
export function hasInvalidGrades(appData) {
	return (appData?.decks || []).some((deck) =>
		(deck.cards || []).some((card) =>
			(card.reviews || []).some((review) => !isValidGrade(review))
		)
	);
}
