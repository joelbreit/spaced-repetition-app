// Anki export, part 2: the rows from buildAnkiExport() written as an .apkg,
// Anki's package: a zip of collection.anki2 (an SQLite database, the
// schema-11 layout every Anki version imports), a `media` file mapping
// numbered entries to file names, and the media files themselves.
//
// The note types render the app's Markdown with _flashcards-markdown.js
// (marked plus cardScript.js), which travels in the package's media. Anki
// keeps media whose names start with "_" even when no note mentions them.

import { BASIC_MODEL_ID, CLOZE_MODEL_ID } from './export';

export const CARD_SCRIPT_NAME = '_flashcards-markdown.js';

// Loads the renderer once per card view (the reviewer reuses its page)
const RENDER = `<script>
(function () {
	if (window.flashcardsMarkdown) return window.flashcardsMarkdown.render();
	var script = document.createElement('script');
	script.src = '${CARD_SCRIPT_NAME}';
	script.onload = function () { window.flashcardsMarkdown.render(); };
	document.body.appendChild(script);
})();
</script>`;

const CSS = `.card {
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
	font-size: 20px;
	line-height: 1.5;
	text-align: center;
	color: #1f2937;
	background-color: #ffffff;
}
.card.nightMode { color: #e2e8f0; background-color: #0f172a; }
.fc-md { display: inline-block; max-width: 40em; text-align: left; }
.fc-md p { margin: 0.4em 0; }
.fc-md img { max-width: 100%; height: auto; }
.fc-md pre {
	padding: 0.6em 0.8em;
	border-radius: 6px;
	background: rgba(127, 127, 127, 0.12);
	overflow-x: auto;
	font-size: 0.85em;
}
.fc-md code { font-family: ui-monospace, Menlo, Consolas, monospace; }
.fc-md table { border-collapse: collapse; }
.fc-md th, .fc-md td { border: 1px solid rgba(127, 127, 127, 0.4); padding: 0.25em 0.5em; }
.cloze { font-weight: bold; color: #0d9488; }
.nightMode .cloze { color: #2dd4bf; }
`;

const md = (field) => `<div class="fc-md">${field}</div>`;

const field = (name, ord) => ({
	name,
	ord,
	sticky: false,
	rtl: false,
	font: 'Arial',
	size: 20,
	media: [],
});

const template = (name, ord, qfmt, afmt) => ({
	name,
	ord,
	qfmt,
	afmt,
	did: null,
	bqfmt: '',
	bafmt: '',
});

const LATEX_PRE =
	'\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n';

function noteTypes(mod) {
	const common = {
		mod,
		usn: -1,
		did: 1,
		css: CSS,
		latexPre: LATEX_PRE,
		latexPost: '\\end{document}',
		latexsvg: false,
		sortf: 0,
		tags: [],
		vers: [],
	};
	return {
		[BASIC_MODEL_ID]: {
			...common,
			id: BASIC_MODEL_ID,
			name: 'Flashcards',
			type: 0,
			flds: [
				field('Front', 0),
				field('Back', 1),
				field('Add Reverse', 2),
			],
			tmpls: [
				template(
					'Card 1',
					0,
					md('{{Front}}') + RENDER,
					'{{FrontSide}}\n<hr id="answer">\n' +
						md('{{Back}}') +
						RENDER
				),
				template(
					'Card 2',
					1,
					'{{#Add Reverse}}' +
						md('{{Back}}') +
						RENDER +
						'{{/Add Reverse}}',
					'{{FrontSide}}\n<hr id="answer">\n' +
						md('{{Front}}') +
						RENDER
				),
			],
			req: [
				[0, 'any', [0]],
				[1, 'all', [1, 2]],
			],
		},
		[CLOZE_MODEL_ID]: {
			...common,
			id: CLOZE_MODEL_ID,
			name: 'Flashcards Cloze',
			type: 1,
			flds: [field('Text', 0), field('Back Extra', 1)],
			tmpls: [
				template(
					'Cloze',
					0,
					md('{{cloze:Text}}') + RENDER,
					md('{{cloze:Text}}') +
						'{{#Back Extra}}\n<hr>\n' +
						md('{{Back Extra}}') +
						'{{/Back Extra}}' +
						RENDER
				),
			],
		},
	};
}

const SCHEMA = `
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
`;

const DECK_CONFIG = {
	1: {
		id: 1,
		name: 'Default',
		mod: 0,
		usn: 0,
		maxTaken: 60,
		autoplay: true,
		timer: 0,
		replayq: true,
		dyn: false,
		new: {
			bury: false,
			delays: [1, 10],
			initialFactor: 2500,
			ints: [1, 4, 0],
			order: 1,
			perDay: 20,
		},
		lapse: {
			delays: [10],
			leechAction: 1,
			leechFails: 8,
			minInt: 1,
			mult: 0,
		},
		rev: {
			bury: false,
			ease4: 1.3,
			ivlFct: 1,
			maxIvl: 36500,
			perDay: 200,
			hardFactor: 1.2,
		},
	},
};

const deckJson = (id, name, mod) => ({
	id,
	name,
	mod,
	usn: -1,
	desc: '',
	dyn: 0,
	conf: 1,
	collapsed: false,
	browserCollapsed: false,
	extendNew: 0,
	extendRev: 0,
	newToday: [0, 0],
	revToday: [0, 0],
	lrnToday: [0, 0],
	timeToday: [0, 0],
});

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

// A field as plain text, as Anki sorts and compares it: tags dropped
// (images by their file name), entities decoded
export function plainField(html) {
	return html
		.replace(/<img[^>]*src="([^"]*)"[^>]*>/gi, ' $1 ')
		.replace(/<br\s*\/?>/gi, ' ')
		.replace(/<[^>]+>/g, '')
		.replace(/&(amp|lt|gt|quot|nbsp);/g, (match, name) => ENTITIES[name])
		.trim();
}

// Anki's duplicate check: the first 8 hex digits of the SHA-1 of the first
// field's plain text, as a number
async function checksum(text) {
	const digest = await crypto.subtle.digest(
		'SHA-1',
		new TextEncoder().encode(text)
	);
	const bytes = new Uint8Array(digest);
	return (
		((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0
	);
}

/**
 * Write the collection database
 * @param {Object} built - from buildAnkiExport
 * @param {Object} SQL - an initialized sql.js module
 * @param {number} now - ms
 * @returns {Promise<Uint8Array>} the SQLite file
 */
export async function writeCollection(built, SQL, now) {
	const mod = Math.floor(now / 1000);
	const db = new SQL.Database();
	try {
		db.run(SCHEMA);
		const decks = { 1: deckJson(1, 'Default', mod) };
		built.decks.forEach(({ id, name }) => {
			decks[id] = deckJson(id, name, mod);
		});
		const conf = {
			activeDecks: [1],
			curDeck: 1,
			newSpread: 0,
			collapseTime: 1200,
			timeLim: 0,
			estTimes: true,
			dueCounts: true,
			curModel: String(BASIC_MODEL_ID),
			nextPos: built.cards.length + 1,
			sortType: 'noteFld',
			sortBackwards: false,
			addToCur: true,
			schedVer: 2,
			rollover: 4,
		};
		db.run(
			'INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)',
			[
				Math.floor(built.crt / 1000),
				now,
				now,
				JSON.stringify(conf),
				JSON.stringify(noteTypes(mod)),
				JSON.stringify(decks),
				JSON.stringify(DECK_CONFIG),
				'{}',
			]
		);

		const insertNote = db.prepare(
			'INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, ?)'
		);
		for (const note of built.notes) {
			const sortField = plainField(note.fields[0]);
			insertNote.run([
				note.id,
				note.guid,
				note.modelId,
				note.mod,
				note.tags.length ? ` ${note.tags.join(' ')} ` : '',
				note.fields.join('\x1f'),
				sortField,
				await checksum(sortField),
				'',
			]);
		}
		insertNote.free();

		const insertCard = db.prepare(
			'INSERT INTO cards VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)'
		);
		built.cards.forEach((c) =>
			insertCard.run([
				c.id,
				c.nid,
				c.did,
				c.ord,
				c.mod,
				c.type,
				c.queue,
				c.due,
				c.ivl,
				c.factor,
				c.reps,
				c.lapses,
				c.left,
				c.flags,
				'',
			])
		);
		insertCard.free();

		const insertRevlog = db.prepare(
			'INSERT INTO revlog VALUES (?, ?, -1, ?, ?, ?, ?, ?, ?)'
		);
		built.revlog.forEach((r) =>
			insertRevlog.run([
				r.id,
				r.cid,
				r.ease,
				r.ivl,
				r.lastIvl,
				r.factor,
				r.time,
				r.type,
			])
		);
		insertRevlog.free();

		return db.export();
	} finally {
		db.close();
	}
}

/**
 * The .apkg file
 * @param {Object} built - from buildAnkiExport
 * @param {Object} options
 * @param {Object} options.SQL - an initialized sql.js module
 * @param {string} options.cardScript - _flashcards-markdown.js's source
 * @param {(name: string) => Promise<Blob>} options.getImage - image bytes
 * @param {number} [options.now]
 * @returns {Promise<Uint8Array>} the zip
 * @throws {Error} naming the images that couldn't be loaded
 */
export async function writeAnkiPackage(
	built,
	{ SQL, cardScript, getImage, now = Date.now() }
) {
	const { zipSync, strToU8 } = await import('fflate');
	const collection = await writeCollection(built, SQL, now);

	const images = await Promise.allSettled(
		built.mediaNames.map(async (name) => [
			name,
			new Uint8Array(await (await getImage(name)).arrayBuffer()),
		])
	);
	const failed = images.filter((r) => r.status === 'rejected');
	if (failed.length) {
		throw new Error(
			`${failed.length} of ${built.mediaNames.length} images couldn't be loaded (${failed[0].reason?.message || 'unknown error'})`
		);
	}

	const files = [
		[CARD_SCRIPT_NAME, strToU8(cardScript)],
		...images.map((r) => r.value),
	];
	const mediaMap = {};
	const entries = { 'collection.anki2': collection };
	files.forEach(([name, bytes], i) => {
		mediaMap[i] = name;
		// Images are already compressed (except SVG): store them as they are
		entries[String(i)] = /\.(jpg|png|gif|webp)$/.test(name)
			? [bytes, { level: 0 }]
			: bytes;
	});
	entries.media = strToU8(JSON.stringify(mediaMap));
	return zipSync(entries);
}
