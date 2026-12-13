import { describe, expect, it } from 'vitest';
import { decksUnder, folderIdsUnder } from '../folderTree';
import { schedulerForNewDeck, withDecksScheduler } from '.';

// languages/
//   spanish/  (deck verbs: sm2, deck nouns)
//   empty/    (no decks)
// deck top (top level)
const folder = (folderId, parentFolderId = null) => ({
	folderId,
	parentFolderId,
});
const deck = (deckId, parentFolderId, extra = {}) => ({
	deckId,
	parentFolderId,
	cards: [],
	...extra,
});
const data = {
	folders: [
		folder('languages'),
		folder('spanish', 'languages'),
		folder('empty', 'languages'),
	],
	decks: [
		deck('verbs', 'spanish', { scheduler: 'sm2' }),
		deck('nouns', 'spanish'),
		deck('top', null),
	],
};
const ids = (decks) => decks.map((d) => d.deckId).sort();

describe('folder tree', () => {
	it('finds folders at any depth, not counting the folder itself', () => {
		expect(folderIdsUnder(data, 'languages').sort()).toEqual([
			'empty',
			'spanish',
		]);
		expect(folderIdsUnder(data, 'spanish')).toEqual([]);
		expect(folderIdsUnder(data, null)).toHaveLength(3);
	});

	it('finds decks at any depth, and every deck at the top level', () => {
		expect(ids(decksUnder(data, 'languages'))).toEqual(['nouns', 'verbs']);
		expect(ids(decksUnder(data, 'empty'))).toEqual([]);
		expect(ids(decksUnder(data, null))).toEqual(['nouns', 'top', 'verbs']);
	});

	it('survives a folder that is its own ancestor', () => {
		const loop = {
			folders: [folder('a', 'b'), folder('b', 'a')],
			decks: [deck('d', 'b')],
		};
		expect(ids(decksUnder(loop, 'a'))).toEqual(['d']);
	});
});

describe('withDecksScheduler', () => {
	it('switches only the decks named', () => {
		const next = withDecksScheduler(data, ['nouns', 'top'], 'sm2');
		expect(next.decks.map((d) => d.scheduler)).toEqual([
			'sm2',
			'sm2',
			'sm2',
		]);
		expect(withDecksScheduler(data, ['nouns'], 'sm2').decks[2]).toBe(
			data.decks[2]
		);
	});

	it('leaves decks already on it untouched, so they are not saved again', () => {
		const next = withDecksScheduler(data, ['verbs', 'nouns'], 'sm2');
		expect(next.decks[0]).toBe(data.decks[0]);
	});

	it("doesn't store the default", () => {
		const next = withDecksScheduler(data, ['verbs'], 'elastic');
		expect('scheduler' in next.decks[0]).toBe(false);
	});

	it('ignores a scheduler it does not know', () => {
		expect(withDecksScheduler(data, ['nouns'], 'nope')).toBe(data);
	});
});

describe('schedulerForNewDeck', () => {
	const allSm2 = withDecksScheduler(data, ['nouns', 'top'], 'sm2');

	it('uses the default when the decks there disagree', () => {
		expect(schedulerForNewDeck(data, 'spanish')).toBe('elastic');
		expect(schedulerForNewDeck(data, null)).toBe('elastic');
	});

	it('follows the decks there when they agree', () => {
		const spanishSm2 = withDecksScheduler(data, ['nouns'], 'sm2');
		expect(schedulerForNewDeck(spanishSm2, 'spanish')).toBe('sm2');
		expect(schedulerForNewDeck(spanishSm2, 'languages')).toBe('sm2');
		expect(schedulerForNewDeck(spanishSm2, null)).toBe('elastic');
		expect(schedulerForNewDeck(allSm2, null)).toBe('sm2');
	});

	it('asks the folder above when a folder has no decks', () => {
		const spanishSm2 = withDecksScheduler(data, ['nouns'], 'sm2');
		expect(schedulerForNewDeck(spanishSm2, 'empty')).toBe('sm2');
		expect(schedulerForNewDeck(data, 'empty')).toBe('elastic');
	});

	it("doesn't count archived decks", () => {
		const archived = {
			...data,
			decks: data.decks.map((d) =>
				d.deckId === 'nouns' ? { ...d, isArchived: true } : d
			),
		};
		expect(schedulerForNewDeck(archived, 'spanish')).toBe('sm2');
	});

	it('uses the default with no decks at all', () => {
		expect(schedulerForNewDeck({ folders: [], decks: [] }, null)).toBe(
			'elastic'
		);
	});
});
