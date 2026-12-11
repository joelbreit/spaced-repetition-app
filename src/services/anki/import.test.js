import { readFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { decompress } from 'fzstd';
import { beforeAll, describe, expect, it } from 'vitest';
import { EASE } from '../grades';
import { resolveNotes } from '../notes';
import { buildAnkiExport, DAY } from './export';
import {
	ankiImageNames,
	decodeEntities,
	fromField,
	planAnkiImport,
} from './import';
import { readAnkiPackage } from './read';
import { IMAGE, NOW, packageOf, sampleData, withSm2 } from './testData';

// The sample data after a week in Anki: fixtures/trial.py made these from
// the package export.test.js writes, and wrote down what Anki says about
// each card in trial.json
const fixture = (name) =>
	new Uint8Array(
		readFileSync(new URL(`./fixtures/${name}`, import.meta.url))
	);
const anki = JSON.parse(
	readFileSync(new URL('./fixtures/trial.json', import.meta.url), 'utf8')
);
const ankiCard = (guid, ord) =>
	anki.cards.find((c) => c.guid === guid && c.ord === ord);

const RIBOSOME = `${'b'.repeat(64)}.png`;
const IMPORT_NOW = Date.UTC(2026, 11, 12);
// 4am on an Anki "YYYY-MM-DD" (the tests run in UTC, as Anki did)
const dayStartOf = (date) => Date.parse(`${date}T04:00:00Z`);
const learningDue = (iso) => Date.parse(`${iso}Z`);

// App data as it was when exported, with the in-memory fields
const appData = () => resolveNotes(sampleData());
const cardOf = (data, cardId) =>
	data.decks.flatMap((d) => d.cards).find((c) => c.cardId === cardId);
const deckOfCard = (data, cardId) =>
	data.decks.find((d) => d.cards.some((c) => c.cardId === cardId));
const noteOf = (data, noteId) => data.notes.find((n) => n.noteId === noteId);

let SQL;
let col;
let legacyCol;
beforeAll(async () => {
	SQL = await initSqlJs();
	col = readAnkiPackage(fixture('trial.apkg'), { SQL, decompress });
	legacyCol = readAnkiPackage(fixture('trial-legacy.apkg'), {
		SQL,
		decompress,
	});
});

const plan = (data, c = col, options = {}) =>
	planAnkiImport(data, c, {
		now: IMPORT_NOW,
		imageNames: new Map([['ribosome.png', RIBOSOME]]),
		...options,
	});

describe('fromField', () => {
	it('undoes what the export did', () => {
		expect(
			fromField(
				`Is \`a &lt; b\`?<br><br>Yes <img src="${IMAGE}" alt="diagram">`
			).text
		).toBe(`Is \`a < b\`?\n\nYes ![diagram](media:${IMAGE})`);
	});

	it("reads what Anki's editor writes", () => {
		expect(
			fromField(
				'Energy <b>currency</b>&nbsp;of the cell<div>Made in &lt;mitochondria&gt;</div><div><br></div>'
			).text
		).toBe('Energy **currency** of the cell\nMade in <mitochondria>');
		expect(
			fromField('<i>see</i> <a href="https://x.org/?a=1&amp;b=2">x</a>')
				.text
		).toBe('*see* [x](https://x.org/?a=1&b=2)');
		expect(fromField('H<sub>2</sub>O<script>alert(1)</script>').text).toBe(
			'H2O'
		);
	});

	it("names Anki's images as the app does, or leaves them out", () => {
		const names = new Map([['paste 1.png', RIBOSOME]]);
		expect(
			fromField(
				'<img src="paste%201.png"><img src="paste 1.png">',
				(src) => names.get(src)
			)
		).toEqual({
			text: `![](media:${RIBOSOME})`,
			missing: ['paste%201.png'],
		});
	});

	it('decodes entities', () => {
		expect(decodeEntities('&#x1F600; &#65; &amp;lt; &nbsp;&bogus;')).toBe(
			'😀 A &lt;  &bogus;'
		);
	});
});

describe('readAnkiPackage', () => {
	it('reads new and old packages alike', () => {
		const shape = (c) => ({
			crt: c.crt,
			decks: [...c.decks.values()].sort(),
			noteTypes: [...c.noteTypes.values()]
				.map((t) => `${t.name}${t.cloze ? ' (cloze)' : ''}`)
				.sort(),
			notes: c.notes,
			cards: c.cards,
			revlog: c.revlog,
			media: [...c.mediaNames].sort(),
		});
		expect(shape(legacyCol)).toEqual(shape(col));
		expect(col.decks.get(col.cards[0].did)).toBe('Bio::Cells::Organelles');
		expect(col.getMedia('ribosome.png').slice(0, 4)).toEqual(
			new Uint8Array([137, 80, 78, 71])
		);
	});

	it('lists the images new notes use', () => {
		expect(ankiImageNames(col)).toEqual(['ribosome.png']);
	});

	it("turns away files that aren't Anki packages", () => {
		expect(() =>
			readAnkiPackage(new Uint8Array([1, 2, 3]), { SQL, decompress })
		).toThrow("isn't an Anki package");
	});
});

describe('planAnkiImport', () => {
	it('brings in reviews and Anki’s schedule for a graded review card', () => {
		const { data } = plan(appData());
		const card = cardOf(data, 'card-forward');
		const expected = ankiCard('note-basic', 0);
		const last = expected.revlog[expected.revlog.length - 1];

		expect(card.reviews).toHaveLength(5);
		expect(card.reviews[4]).toMatchObject({
			reviewId: `anki-${last.id}`,
			timestamp: last.id,
			ease: EASE.EASY,
			interval: expected.ivl * DAY,
			kind: 'review',
			scheduler: 'fsrs',
			source: 'anki',
		});
		expect(card).toMatchObject({
			whenDue: dayStartOf(expected.due),
			interval: expected.ivl * DAY,
			lastReviewed: last.id,
			reps: 5,
			sm2: { factor: expected.factor / 1000 },
			fsrs: {
				s: expect.closeTo(expected.memory.s, 3),
				d: expect.closeTo(expected.memory.d, 3),
				seeded: false,
			},
			isFlagged: true,
		});
	});

	it('keeps the app’s reviews, recognising the ones it exported', () => {
		const before = appData();
		const { data } = plan(before);
		const old = cardOf(before, 'card-forward').reviews;
		expect(cardOf(data, 'card-forward').reviews.slice(0, 4)).toEqual(old);
	});

	it('puts a card graded in learning on its learning step', () => {
		const { data } = plan(appData());
		const reverse = cardOf(data, 'card-reverse');
		const expected = ankiCard('note-basic', 1);
		expect(reverse.reviews).toEqual([
			expect.objectContaining({
				ease: EASE.GOOD,
				kind: 'learn',
				interval: 600 * 1000,
			}),
		]);
		expect(reverse.whenDue).toBe(learningDue(expected.due));
		expect(reverse.interval).toBe(
			reverse.whenDue - reverse.reviews[0].timestamp
		);

		const misc = cardOf(data, 'card-misc');
		expect(misc.reviews.at(-1)).toMatchObject({
			ease: EASE.MISSED,
			kind: 'review',
		});
		expect(misc.whenDue).toBe(learningDue(ankiCard('note-misc', 0).due));
		// Anki's orange flag is a flag here
		expect(misc.isFlagged).toBe(true);
	});

	it('takes the step Anki has a card on, for SM-2', () => {
		const { data } = plan(appData());
		const left = (guid, ord) => {
			const note = col.notes.find((n) => n.guid === guid);
			return col.cards.find((c) => c.nid === note.id && c.ord === ord)
				.left;
		};
		// Good on a new card: on the second of the two learning steps
		expect(left('note-basic', 1)).toBe(1);
		expect(cardOf(data, 'card-reverse').steps).toEqual({ at: 1 });
		// Again in review: relearning, back to Anki's 3 days after
		expect(left('note-misc', 0)).toBe(1);
		expect(cardOf(data, 'card-misc')).toMatchObject({
			steps: { at: 0, relearning: true, days: 3 },
			sm2: { factor: 2.3 },
		});
		// A review card is in no steps
		expect(cardOf(data, 'card-forward')).not.toHaveProperty('steps');
	});

	it('makes a due date set in Anki a catch-up', () => {
		const before = appData();
		const { data } = plan(before);
		const card = cardOf(data, 'card-cloze-1');
		const expected = ankiCard('note-cloze', 0);
		const manual = expected.revlog.at(-1);
		expect(manual.type).toBe(4);
		expect(card.reviews.at(-1)).toMatchObject({
			ease: EASE.GOOD,
			kind: 'relearn',
		});
		expect(card.whenDue).toBe(dayStartOf(expected.due));
		expect(card.reschedules.at(-1)).toEqual({
			reviewId: `anki-${manual.id}`,
			type: 'reschedule',
			timestamp: manual.id,
			interval: 3 * DAY,
			lastInterval: cardOf(before, 'card-cloze-1').interval,
			previousWhenDue: cardOf(before, 'card-cloze-1').whenDue,
			source: 'anki',
		});
		expect(card.sm2).toEqual({ factor: 1.95 });
	});

	it('brings in suspensions, edits, tags and stars', () => {
		const { data, summary } = plan(appData());
		expect(cardOf(data, 'card-cloze-2').suspended).toBe(true);
		expect(cardOf(data, 'card-cloze-2').reviews ?? []).toEqual([]);
		expect(noteOf(data, 'note-basic')).toMatchObject({
			front: 'What is ATP?',
			back: 'Energy **currency** of the cell\nMade in <mitochondria>',
			tags: ['biology'],
		});
		// The "marked" tag came off in Anki
		expect(cardOf(data, 'card-forward').isStarred).toBeUndefined();
		expect(summary).toMatchObject({
			notesUpdated: 1,
			starsChanged: 1,
			suspensionsChanged: 1,
			// Anki's orange flag on card-misc
			flagsChanged: 1,
			textChanges: [
				{
					before: 'Energy',
					after: 'Energy **currency** of the cell\nMade in <mitochondria>',
				},
			],
		});
	});

	it('adds notes made in Anki, in the right decks', () => {
		const { data, summary, imagesUsed } = plan(appData());
		const basic = data.notes.find((n) => n.ankiGuid === 'anki-basic-guid');
		expect(basic).toMatchObject({
			front: 'What is a ribosome?',
			back: `Protein factory\n![](media:${RIBOSOME})`,
		});
		const [ribosome] = data.decks
			.flatMap((d) => d.cards)
			.filter((c) => c.noteId === basic.noteId);
		// Where most of its Anki deck's cards are
		expect(deckOfCard(data, ribosome.cardId).deckId).toBe('d-organelles');
		expect(ribosome.reviews).toHaveLength(1);
		expect(ribosome.whenDue).toBe(
			learningDue(ankiCard('anki-basic-guid', 0).due)
		);

		const cloze = data.notes.find((n) => n.ankiGuid === 'anki-cloze-guid');
		expect(cloze).toMatchObject({
			type: 'cloze',
			text: 'Water is {{c1::H2O}} and salt {{c2::NaCl}}',
		});
		const clozeCards = data.decks
			.flatMap((d) => d.cards)
			.filter((c) => c.noteId === cloze.noteId);
		expect(clozeCards.map((c) => c.ord).sort()).toEqual([1, 2]);
		expect(clozeCards.every((c) => !c.reviews.length)).toBe(true);
		// A new deck, in a new folder
		const chem = deckOfCard(data, clozeCards[0].cardId);
		expect(chem.deckName).toBe('Basics');
		expect(
			data.folders.find((f) => f.folderId === chem.parentFolderId)
				.folderName
		).toBe('Chem');

		expect(summary).toMatchObject({
			notesCreated: 2,
			cardsCreated: 3,
			decksCreated: ['Chem::Basics'],
			foldersCreated: 1,
			reviewsAdded: 5,
			cardsWithReviews: 5,
			scheduled: 4,
		});
		expect([...imagesUsed]).toEqual([RIBOSOME]);
	});

	it('leaves alone what Anki didn’t touch', () => {
		const before = appData();
		const { data } = plan(before);
		expect(noteOf(data, 'note-empty')).toEqual(
			noteOf(before, 'note-empty')
		);
		expect(cardOf(data, 'card-empty')).toEqual(
			cardOf(before, 'card-empty')
		);
		expect(noteOf(data, 'note-misc')).toEqual(noteOf(before, 'note-misc'));
	});

	it('changes nothing the second time', () => {
		const once = plan(appData()).data;
		const twice = plan(resolveNotes(once));
		expect(twice.summary).toMatchObject({
			reviewsAdded: 0,
			scheduled: 0,
			notesUpdated: 0,
			notesCreated: 0,
			cardsCreated: 0,
			starsChanged: 0,
			flagsChanged: 0,
			suspensionsChanged: 0,
		});
		expect(twice.data.decks).toEqual(resolveNotes(once).decks);
	});

	it('changes nothing for a package the app just exported', async () => {
		// SM-2 state too: steps and ease go out and come back the same
		const data = withSm2(appData());
		const zip = await packageOf(
			buildAnkiExport(data, {}, { now: NOW }),
			SQL
		);
		const own = readAnkiPackage(zip, { SQL, decompress });
		const { summary, data: after } = planAnkiImport(data, own, {
			now: NOW,
		});
		expect(summary).toMatchObject({
			reviewsAdded: 0,
			scheduled: 0,
			notesUpdated: 0,
			notesCreated: 0,
			cardsCreated: 0,
			textChanges: [],
		});
		expect(after.decks).toEqual(data.decks);
	});

	it('keeps text changed here after the edit in Anki', () => {
		const data = appData();
		data.notes = data.notes.map((n) =>
			n.noteId === 'note-basic'
				? { ...n, back: 'Changed here', updatedAt: IMPORT_NOW }
				: n
		);
		const { data: after, summary, notices } = plan(data);
		expect(noteOf(after, 'note-basic').back).toBe('Changed here');
		expect(summary.keptAppText).toBe(1);
		expect(notices.join('\n')).toContain('the text here was kept');
		// The grades still come in
		expect(cardOf(after, 'card-forward').reviews).toHaveLength(5);
	});

	it('keeps the schedule here when the last review was here', () => {
		const data = appData();
		const later = Date.now() + DAY;
		data.decks = data.decks.map((d) => ({
			...d,
			cards: d.cards.map((c) =>
				c.cardId === 'card-forward'
					? {
							...c,
							reviews: [
								...c.reviews,
								{
									reviewId: 'here',
									timestamp: later,
									ease: EASE.GOOD,
									interval: 30 * DAY,
								},
							],
							whenDue: later + 30 * DAY,
							interval: 30 * DAY,
							lastReviewed: later,
							reps: 5,
						}
					: c
			),
		}));
		const { data: after } = plan(data);
		const card = cardOf(after, 'card-forward');
		expect(card.reviews).toHaveLength(6);
		expect(card.reviews.at(-1).reviewId).toBe('here');
		expect(card).toMatchObject({
			whenDue: later + 30 * DAY,
			interval: 30 * DAY,
			lastReviewed: later,
			reps: 6,
		});
	});

	it("doesn't bring back notes deleted here since the export", () => {
		const data = appData();
		data.notes = data.notes.filter((n) => n.noteId !== 'note-misc');
		data.decks = data.decks.map((d) => ({
			...d,
			cards: d.cards.filter((c) => c.noteId !== 'note-misc'),
		}));
		const { data: after, summary } = plan(data);
		expect(summary.skippedDeletedNotes).toBe(1);
		expect(after.notes.some((n) => n.noteId === 'note-misc')).toBe(false);
		expect(
			after.decks.flatMap((d) => d.cards).map((c) => c.noteId)
		).not.toContain('note-misc');
	});

	it('deletes cloze cards whose number left the text in Anki', () => {
		const edited = {
			...col,
			notes: col.notes.map((n) =>
				n.guid === 'note-cloze'
					? {
							...n,
							mod: IMPORT_NOW / 1000,
							fields: ['The {{c1::mitochondria}} is it', ''],
						}
					: n
			),
		};
		const { data, summary } = plan(appData(), edited);
		expect(cardOf(data, 'card-cloze-2')).toBeUndefined();
		expect(cardOf(data, 'card-cloze-1')).toBeDefined();
		expect(summary.deletedCards).toHaveLength(1);
		expect(noteOf(data, 'note-cloze').extra).toBeUndefined();
	});

	it('warns when the package has no history', () => {
		const bare = { ...col, revlog: [] };
		expect(plan(appData(), bare).notices.join('\n')).toContain(
			'Include scheduling information'
		);
	});
});
