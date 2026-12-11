// Sample app data for the Anki tests: what export.test.js exports, and what
// the package in fixtures/ was made from (fixtures/trial.py). Changing it
// means making those packages again.

import { readFileSync } from 'node:fs';
import { EASE } from '../grades';
import { applyReview } from '../schedulers';
import { DAY } from './export';
import { writeAnkiPackage } from './package';

export const HOUR = 60 * 60 * 1000;
// Noon local time, so day starts (4am) are unambiguous
export const T0 = new Date(2026, 0, 1, 12).getTime();
export const NOW = T0 + 20 * DAY;
export const IMAGE = `${'a'.repeat(64)}.png`;

const review = (card, ease, at) =>
	applyReview(card, ease, { timestamp: at, reviewDuration: 4000 });

export function sampleData() {
	// Good on days 1, 2, 4 and 8: an 8-day interval, due on day 16
	let forward = {
		cardId: 'card-forward',
		noteId: 'note-basic',
		createdAt: T0,
		isStarred: true,
		isFlagged: true,
	};
	[1, 2, 4, 8].forEach((day) => {
		forward = review(forward, EASE.GOOD, T0 + day * DAY);
	});

	// Good twice (20 s, then 4 days), Effortful, Missed (2 days), then Bad:
	// relearning, due in 10 seconds
	let cloze1 = {
		cardId: 'card-cloze-1',
		noteId: 'note-cloze',
		template: 'cloze',
		ord: 1,
		createdAt: T0,
	};
	cloze1 = review(cloze1, EASE.GOOD, T0 + 1 * DAY);
	cloze1 = review(cloze1, EASE.GOOD, T0 + 3 * DAY);
	cloze1 = review(cloze1, EASE.EFFORTFUL, T0 + 7 * DAY);
	cloze1 = review(cloze1, EASE.MISSED, NOW - 2 * HOUR);
	cloze1 = review(cloze1, EASE.BAD, NOW - 10 * 1000);

	// A catch-up after its last review
	let misc = { cardId: 'card-misc', noteId: 'note-misc', createdAt: T0 };
	misc = review(misc, EASE.GOOD, T0 + 1 * DAY);
	misc = review(misc, EASE.GOOD, T0 + 3 * DAY);
	misc = {
		...misc,
		interval: 2 * DAY,
		whenDue: NOW + DAY,
		reschedules: [
			{
				reviewId: 'reschedule-1',
				type: 'reschedule',
				timestamp: NOW - HOUR,
				interval: 2 * DAY,
				lastInterval: 4 * DAY,
				previousWhenDue: T0 + 7 * DAY,
			},
		],
	};

	return {
		folders: [
			{ folderId: 'f-bio', folderName: 'Bio', parentFolderId: null },
			{
				folderId: 'f-cells',
				folderName: 'Cells',
				parentFolderId: 'f-bio',
			},
		],
		notes: [
			{ noteId: 'note-basic', front: 'What is ATP?', back: 'Energy' },
			{
				noteId: 'note-cloze',
				type: 'cloze',
				text: 'The {{c1::mitochondria}} is the {{c2::powerhouse::energy}} of the cell',
				extra: 'From *biology*',
			},
			{
				noteId: 'note-misc',
				front: 'Is `a < b`?\n\n```js\nif (a < b) {}\n```',
				back: `Yes ![diagram](media:${IMAGE})`,
			},
			{ noteId: 'note-empty', front: 'No back', back: '  ' },
		],
		decks: [
			{
				deckId: 'd-organelles',
				deckName: 'Organelles',
				parentFolderId: 'f-cells',
				cards: [
					forward,
					{
						cardId: 'card-reverse',
						noteId: 'note-basic',
						template: 'reverse',
						createdAt: T0,
					},
					cloze1,
					{
						cardId: 'card-cloze-2',
						noteId: 'note-cloze',
						template: 'cloze',
						ord: 2,
						createdAt: T0,
					},
				],
			},
			{
				deckId: 'd-misc',
				deckName: 'Misc::Stuff',
				parentFolderId: null,
				cards: [
					misc,
					{
						cardId: 'card-empty',
						noteId: 'note-empty',
						createdAt: T0,
					},
				],
			},
		],
	};
}

/** The card script as the app ships it (marked, then cardScript.js) */
export const cardScript = () =>
	[
		readFileSync(
			new URL(
				'../../../node_modules/marked/lib/marked.umd.js',
				import.meta.url
			),
			'utf8'
		),
		readFileSync(new URL('./cardScript.js', import.meta.url), 'utf8'),
	].join('\n');

/** An .apkg of built rows, with a stand-in for every image */
export const packageOf = (built, SQL) =>
	writeAnkiPackage(built, {
		SQL,
		cardScript: cardScript(),
		getImage: async () => new Blob([new Uint8Array([137, 80, 78, 71])]),
		now: NOW,
	});

/**
 * The sample data with SM-2 state on three cards: the forward card's ease
 * risen to 265%, the first cloze card relearning (back to 3 days, ease 210%)
 * and the misc card on its second learning step.
 */
export function withSm2(data) {
	const changes = {
		'card-forward': { sm2: { factor: 2.65 } },
		'card-cloze-1': {
			steps: { at: 0, relearning: true, days: 3 },
			sm2: { factor: 2.1 },
		},
		'card-misc': { steps: { at: 1 } },
	};
	return {
		...data,
		decks: data.decks.map((deck) => ({
			...deck,
			cards: deck.cards.map((card) => ({
				...card,
				...changes[card.cardId],
			})),
		})),
	};
}
