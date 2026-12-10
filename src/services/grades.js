// The four review grades. Each review stores its grade as `ease`, a number
// numbered like Anki's review log where the grades line up: Missed is 1
// (Anki's Again), Effortful 2 (Hard) and Easy 4 (Easy). Bad, which starts a
// card over, has no Anki counterpart and is -1. 3 (Anki's Good) is unused.
// The labels can change without touching saved data.
export const EASE = {
	BAD: -1,
	MISSED: 1,
	EFFORTFUL: 2,
	EASY: 4,
};

// In button order
export const EASES = [EASE.BAD, EASE.MISSED, EASE.EFFORTFUL, EASE.EASY];

export const EASE_LABELS = {
	[EASE.BAD]: 'Bad',
	[EASE.MISSED]: 'Missed',
	[EASE.EFFORTFUL]: 'Effortful',
	[EASE.EASY]: 'Easy',
};

export const isEase = (value) => EASES.includes(value);

/**
 * Whether any review lacks a valid `ease`, such as data saved before grades
 * were numbers (a string `result`). Such data isn't loaded.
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
