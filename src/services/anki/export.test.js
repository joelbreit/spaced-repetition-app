import { writeFileSync } from 'node:fs';
import process from 'node:process';
import initSqlJs from 'sql.js';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { EASE } from '../grades';
import {
	ankiInterval,
	BASIC_MODEL_ID,
	buildAnkiExport,
	CARD_TYPE,
	CLOZE_MODEL_ID,
	DAY,
	dayStart,
	QUEUE,
	REVLOG_TYPE,
	toField,
} from './export';
import { CARD_SCRIPT_NAME, plainField } from './package';
import { IMAGE, NOW, packageOf, sampleData, T0, withSm2 } from './testData';

const cardFor = (built, cardIndex) => built.cards[cardIndex];

describe('toField', () => {
	it('escapes HTML, keeps line breaks and turns images into <img>', () => {
		const names = new Set();
		expect(toField(`a < b & c\nline ![x "y"](media:${IMAGE})`, names)).toBe(
			`a &lt; b &amp; c<br>line <img src="${IMAGE}" alt="x &quot;y&quot;">`
		);
		expect([...names]).toEqual([IMAGE]);
	});
});

describe('ankiInterval', () => {
	it('gives whole days, or negative seconds under a day', () => {
		expect(ankiInterval(8 * DAY)).toBe(8);
		expect(ankiInterval(1.4 * DAY)).toBe(1);
		expect(ankiInterval(10 * 60 * 1000)).toBe(-600);
	});
});

describe('buildAnkiExport', () => {
	const data = sampleData();
	const built = buildAnkiExport(data, {}, { now: NOW });

	it('names decks by their folder path', () => {
		expect(built.decks.map((d) => d.name)).toEqual([
			'Bio::Cells::Organelles',
			'Misc:Stuff',
		]);
	});

	it('starts the collection on the earliest day mentioned', () => {
		expect(built.crt).toBe(dayStart(T0 + DAY));
	});

	it('keeps note ids as guids and Markdown in the fields', () => {
		const [basic, cloze, misc] = built.notes;
		expect(basic).toMatchObject({
			guid: 'note-basic',
			modelId: BASIC_MODEL_ID,
			fields: ['What is ATP?', 'Energy', 'y'],
			tags: ['marked'],
		});
		expect(cloze).toMatchObject({
			guid: 'note-cloze',
			modelId: CLOZE_MODEL_ID,
			fields: [
				'The {{c1::mitochondria}} is the {{c2::powerhouse::energy}} of the cell',
				'From *biology*',
			],
			tags: [],
		});
		expect(misc.fields[0]).toBe(
			'Is `a &lt; b`?<br><br>```js<br>if (a &lt; b) {}<br>```'
		);
		expect(built.mediaNames).toEqual([IMAGE]);
	});

	it('leaves out cards Anki would not make, and says so', () => {
		expect(built.notes).toHaveLength(3);
		expect(built.notices).toEqual([
			'"Misc::Stuff": a card with an empty back was left out',
		]);
	});

	it('maps templates and cloze numbers to ords', () => {
		expect(built.cards.map((c) => c.ord)).toEqual([0, 1, 0, 1, 0]);
	});

	it('makes a card with a long interval a review card due that day', () => {
		const card = cardFor(built, 0);
		const dueDay = Math.floor((dayStart(T0 + 16 * DAY) - built.crt) / DAY);
		expect(card).toMatchObject({
			type: CARD_TYPE.REVIEW,
			queue: QUEUE.REVIEW,
			ivl: 8,
			due: dueDay,
			reps: 4,
			lapses: 0,
			factor: 2500,
			flags: 1,
		});
	});

	it('puts never-reviewed cards in the new queue, in order', () => {
		expect(cardFor(built, 1)).toMatchObject({
			type: CARD_TYPE.NEW,
			queue: QUEUE.NEW,
			due: 1,
			ivl: 0,
			reps: 0,
		});
		expect(cardFor(built, 3)).toMatchObject({ queue: QUEUE.NEW, due: 2 });
	});

	it('makes a lapsed card with a short interval a relearning card', () => {
		// At review: Effortful (-15), then Missed and Bad (-20 each, lapses)
		expect(cardFor(built, 2)).toMatchObject({
			type: CARD_TYPE.RELEARN,
			queue: QUEUE.LEARN,
			due: Math.floor(NOW / 1000),
			ivl: 1,
			factor: 1950,
			lapses: 2,
			reps: 5,
		});
	});

	it('puts SM-2 steps and ease into Anki as they are', () => {
		const sm2 = buildAnkiExport(withSm2(data), {}, { now: NOW });
		// In export order: forward, reverse, cloze 1, cloze 2, misc
		const byId = (cardId) =>
			sm2.cards[
				[
					'card-forward',
					'card-reverse',
					'card-cloze-1',
					'card-cloze-2',
					'card-misc',
				].indexOf(cardId)
			];
		expect(byId('card-forward')).toMatchObject({
			type: CARD_TYPE.REVIEW,
			factor: 2650,
		});
		// Relearning: ivl is the interval it goes back to; one step to go
		expect(byId('card-cloze-1')).toMatchObject({
			type: CARD_TYPE.RELEARN,
			queue: QUEUE.LEARN,
			ivl: 3,
			factor: 2100,
			left: 1,
		});
		// The second of Anki's two learning steps, due tomorrow
		expect(byId('card-misc')).toMatchObject({
			type: CARD_TYPE.LEARN,
			queue: QUEUE.DAY_LEARN,
			ivl: 0,
			factor: 0,
			left: 1,
		});
	});

	it('writes each review to the revlog with Anki grades and types', () => {
		const card = cardFor(built, 2);
		const rows = built.revlog.filter((r) => r.cid === card.id);
		expect(rows.map((r) => [r.ease, r.type])).toEqual([
			[3, REVLOG_TYPE.LEARN],
			[3, REVLOG_TYPE.LEARN],
			[2, REVLOG_TYPE.REVIEW],
			[1, REVLOG_TYPE.REVIEW],
			[1, REVLOG_TYPE.REVIEW],
		]);
		expect(rows.map((r) => r.factor)).toEqual([0, 2500, 2350, 2150, 1950]);
		expect(rows.map((r) => r.ivl)).toEqual([-20, 4, 4, 2, -10]);
		expect(rows[0]).toMatchObject({ lastIvl: 0, ivl: -20, time: 4000 });
		// Ids are review times, bumped by a millisecond when another review
		// (here the forward card's) already has that time
		expect(rows[0].id).toBe(T0 + DAY + 1);
		expect(built.revlog[0].id).toBe(T0 + DAY);
	});

	it('writes a catch-up as a Manual revlog row', () => {
		const card = cardFor(built, 4);
		const rows = built.revlog.filter((r) => r.cid === card.id);
		expect(rows.at(-1)).toMatchObject({
			ease: 0,
			type: REVLOG_TYPE.MANUAL,
			ivl: 2,
			lastIvl: 4,
		});
		expect(card).toMatchObject({ ivl: 2, queue: QUEUE.REVIEW });
	});

	it('exports a deck or a folder alone', () => {
		expect(
			buildAnkiExport(data, { deckId: 'd-misc' }, { now: NOW }).cards
		).toHaveLength(1);
		const folder = buildAnkiExport(
			data,
			{ folderId: 'f-bio' },
			{ now: NOW }
		);
		expect(folder.decks.map((d) => d.name)).toEqual([
			'Bio::Cells::Organelles',
		]);
		expect(folder.cards).toHaveLength(4);
	});

	it('only marks Add Reverse when the reversed card is exported', () => {
		const forwardOnly = {
			...data,
			decks: [
				{
					...data.decks[0],
					cards: data.decks[0].cards.filter(
						(c) => c.cardId !== 'card-reverse'
					),
				},
			],
		};
		const result = buildAnkiExport(forwardOnly, {}, { now: NOW });
		expect(result.notes[0].fields[2]).toBe('');
	});

	it('sends back what came from Anki: suspensions and Easy grades', () => {
		const forward = data.decks[0].cards[0];
		const fromAnki = {
			...data,
			decks: [
				{
					...data.decks[0],
					cards: [
						{
							...forward,
							suspended: true,
							reviews: [
								...forward.reviews,
								{
									reviewId: 'anki-1',
									timestamp: NOW - DAY,
									ease: EASE.EASY,
									interval: 30 * DAY,
									source: 'anki',
								},
							],
						},
					],
				},
			],
		};
		const result = buildAnkiExport(fromAnki, {}, { now: NOW });
		expect(result.cards[0]).toMatchObject({
			type: CARD_TYPE.REVIEW,
			queue: QUEUE.SUSPENDED,
		});
		expect(result.revlog.at(-1)).toMatchObject({ ease: 4, ivl: 30 });
	});
});

describe('plainField', () => {
	it('drops tags, keeps image names and decodes entities', () => {
		expect(plainField(`a &lt; b<br><img src="${IMAGE}">`)).toBe(
			`a < b  ${IMAGE}`
		);
	});
});

describe('writeAnkiPackage', () => {
	it('writes a zip with the collection, the card script and the images', async () => {
		const data = sampleData();
		const built = buildAnkiExport(data, {}, { now: NOW });
		const SQL = await initSqlJs();
		const zip = await packageOf(built, SQL);
		// For checking the file with Anki itself (see docs/Data.md)
		if (process.env.ANKI_EXPORT_OUT) {
			writeFileSync(process.env.ANKI_EXPORT_OUT, zip);
		}

		const files = unzipSync(zip);
		expect(JSON.parse(strFromU8(files.media))).toEqual({
			0: CARD_SCRIPT_NAME,
			1: IMAGE,
		});
		expect(strFromU8(files[0])).toContain('flashcardsMarkdown');

		const db = new SQL.Database(files['collection.anki2']);
		const count = (table) =>
			db.exec(`SELECT count(*) FROM ${table}`)[0].values[0][0];
		expect(count('notes')).toBe(3);
		expect(count('cards')).toBe(5);
		expect(count('revlog')).toBe(built.revlog.length);
		const [[ver, crt]] = db.exec('SELECT ver, crt FROM col')[0].values;
		expect(ver).toBe(11);
		expect(crt).toBe(Math.floor(built.crt / 1000));
		const decks = JSON.parse(
			db.exec('SELECT decks FROM col')[0].values[0][0]
		);
		expect(
			Object.values(decks)
				.map((d) => d.name)
				.sort()
		).toEqual(['Bio::Cells::Organelles', 'Default', 'Misc:Stuff']);
		db.close();
	});
});
