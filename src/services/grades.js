// The four review grades. Each review stores its grade as `ease`, a number
// meaning what it means in Anki's review log: Missed is 1 (Anki's Again),
// Effortful 2 (Hard) and Good 3 (Good). Bad, which starts a card over, has no
// Anki counterpart and is -1. 4 (Anki's Easy) has no button here.
// The labels can change without touching saved data.
export const EASE = {
	BAD: -1,
	MISSED: 1,
	EFFORTFUL: 2,
	GOOD: 3,
};

// In button order
export const EASES = [EASE.BAD, EASE.MISSED, EASE.EFFORTFUL, EASE.GOOD];

export const EASE_LABELS = {
	[EASE.BAD]: 'Bad',
	[EASE.MISSED]: 'Missed',
	[EASE.EFFORTFUL]: 'Effortful',
	[EASE.GOOD]: 'Good',
};

export const isEase = (value) => EASES.includes(value);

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
			(card.reviews || []).some((review) => !isEase(review.ease))
		)
	);
}
