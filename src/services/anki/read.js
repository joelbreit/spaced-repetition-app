// Anki import, part 1: an Anki package (.apkg, or a .colpkg backup) as plain
// rows, the same whichever Anki wrote it.
//
// A package is a zip with the collection (an SQLite database) and its media.
// Anki 2.1.50 and later write `collection.anki21b`, compressed with zstd, in
// schema 18: decks, note types and their fields have tables of their own,
// deck names separate levels with \x1f, note types' settings are protobuf,
// and `media` is a protobuf list. With "Support older Anki versions" (and
// before 2.1.50) it's `collection.anki21` or `collection.anki2` in schema 11,
// with decks and note types as JSON in the `col` row and `media` as JSON.
// Media files are named 0, 1, 2… in the zip, zstd-compressed in the new
// format.

import { unzipSync } from 'fflate';

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];
const isZstd = (bytes) =>
	bytes.length >= 4 && ZSTD_MAGIC.every((b, i) => bytes[i] === b);

// The collection, newest format first (a new package also has an old-format
// collection.anki2 that only says to update Anki)
const COLLECTION_FILES = [
	'collection.anki21b',
	'collection.anki21',
	'collection.anki2',
];

// ---------------------------------------------------------------------------
// Protobuf, just enough for the media list and note type kinds

function readVarint(bytes, start) {
	let value = 0;
	let scale = 1;
	let i = start;
	for (;;) {
		if (i >= bytes.length) throw new Error('Truncated protobuf');
		const byte = bytes[i++];
		value += (byte & 0x7f) * scale;
		if (byte < 0x80) return [value, i];
		scale *= 128;
	}
}

/** The fields of a protobuf message: [{ field, value }], value a number or bytes */
export function protoFields(bytes) {
	const fields = [];
	let i = 0;
	while (i < bytes.length) {
		const [key, afterKey] = readVarint(bytes, i);
		const field = Math.floor(key / 8);
		const wire = key % 8;
		i = afterKey;
		if (wire === 0) {
			const [value, next] = readVarint(bytes, i);
			fields.push({ field, value });
			i = next;
		} else if (wire === 2) {
			const [length, next] = readVarint(bytes, i);
			fields.push({ field, value: bytes.subarray(next, next + length) });
			i = next + length;
		} else if (wire === 1) {
			i += 8;
		} else if (wire === 5) {
			i += 4;
		} else {
			throw new Error(`Unsupported protobuf wire type ${wire}`);
		}
	}
	return fields;
}

const utf8 = new TextDecoder();

// MediaEntries { repeated MediaEntry entries = 1 }, MediaEntry { string
// name = 1; uint32 size = 2; bytes sha1 = 3 }; the nth entry is zip file n
function mediaFromProto(bytes) {
	const media = new Map();
	protoFields(bytes)
		.filter((f) => f.field === 1)
		.forEach((entry, index) => {
			const name = protoFields(entry.value).find((f) => f.field === 1);
			if (name) media.set(utf8.decode(name.value), String(index));
		});
	return media;
}

// ---------------------------------------------------------------------------

const rows = (db, sql) => {
	const result = db.exec(sql)[0];
	if (!result) return [];
	return result.values.map((values) =>
		Object.fromEntries(result.columns.map((c, i) => [c, values[i]]))
	);
};

const hasTable = (db, name) =>
	rows(db, `SELECT name FROM sqlite_master WHERE type = 'table'`).some(
		(r) => r.name === name
	);

const text = (value) =>
	typeof value === 'string' ? value : value ? utf8.decode(value) : '';

const parseJson = (value, fallback) => {
	try {
		return JSON.parse(text(value)) ?? fallback;
	} catch {
		return fallback;
	}
};

// Schema 18: tables for decks, note types, fields and settings
function readSchema18(db) {
	// Names in these tables use Anki's own collation (unicase), which
	// SQLite here doesn't have: their indexes mustn't be used, and the
	// fields table can't be read at all. Fields are read by position.
	const decks = new Map();
	rows(db, 'SELECT id, name FROM decks NOT INDEXED').forEach((d) =>
		decks.set(d.id, d.name.split('\x1f').join('::'))
	);
	const noteTypes = new Map();
	rows(db, 'SELECT id, name, config FROM notetypes NOT INDEXED').forEach(
		(nt) => {
			// NotetypeConfig { Kind kind = 1 } (1 = cloze)
			const kind = protoFields(nt.config || new Uint8Array()).find(
				(f) => f.field === 1
			);
			noteTypes.set(nt.id, { name: nt.name, cloze: kind?.value === 1 });
		}
	);
	const config = new Map();
	rows(db, 'SELECT KEY AS key, val FROM config NOT INDEXED').forEach((c) =>
		config.set(c.key, parseJson(c.val, null))
	);
	return { decks, noteTypes, config };
}

// Schema 11: JSON in the col row
function readSchema11(db) {
	const col = rows(db, 'SELECT conf, models, decks FROM col')[0] || {};
	const decks = new Map();
	Object.values(parseJson(col.decks, {})).forEach((d) =>
		decks.set(Number(d.id), d.name)
	);
	const noteTypes = new Map();
	Object.values(parseJson(col.models, {})).forEach((m) =>
		noteTypes.set(Number(m.id), { name: m.name, cloze: m.type === 1 })
	);
	const config = new Map(Object.entries(parseJson(col.conf, {})));
	return { decks, noteTypes, config };
}

/**
 * Read an Anki package
 * @param {Uint8Array} bytes - the .apkg or .colpkg file
 * @param {{ SQL: Object, decompress: (bytes: Uint8Array) => Uint8Array }}
 *   deps - sql.js, and a zstd decompressor (fzstd's decompress)
 * @returns {{ crt, rollover, decks, noteTypes, notes, cards, revlog,
 *   mediaNames, getMedia }} crt: collection creation (seconds); rollover:
 *   the hour Anki days start (null if the package doesn't say); decks: Map
 *   id → name (`A::B`); noteTypes: Map id → { name, cloze };
 *   notes, cards and revlog: rows; getMedia(name): the file's bytes or null
 */
export function readAnkiPackage(bytes, { SQL, decompress }) {
	let files;
	try {
		// Media can be large; it's read when asked for
		files = unzipSync(bytes, {
			filter: (file) => !/^\d+$/.test(file.name),
		});
	} catch {
		throw new Error(
			"This isn't an Anki package: choose an .apkg (or .colpkg) file exported from Anki"
		);
	}
	const collectionFile = COLLECTION_FILES.find((name) => files[name]);
	if (!collectionFile) {
		throw new Error(
			'This file has no Anki collection in it: choose an .apkg (or .colpkg) file exported from Anki'
		);
	}
	const unpack = (data) => (isZstd(data) ? decompress(data) : data);

	const db = new SQL.Database(unpack(files[collectionFile]));
	try {
		const { decks, noteTypes, config } = hasTable(db, 'notetypes')
			? readSchema18(db)
			: readSchema11(db);
		const col = rows(db, 'SELECT crt FROM col')[0];
		const rollover = config.get('rollover');

		const notes = rows(
			db,
			'SELECT id, guid, mid, mod, tags, flds FROM notes ORDER BY id'
		).map((n) => ({
			id: n.id,
			guid: n.guid,
			mid: n.mid,
			mod: n.mod,
			tags: n.tags.split(/\s+/).filter(Boolean),
			fields: n.flds.split('\x1f'),
		}));
		const cards = rows(
			db,
			`SELECT id, nid, did, ord, mod, type, queue, due, ivl, factor,
				reps, lapses, left, odue, odid, flags, data
			FROM cards ORDER BY id`
		).map((c) => ({
			...c,
			flags: c.flags & 0b111, // the low bits are the flag
			data: parseJson(c.data, {}),
		}));
		const revlog = rows(
			db,
			`SELECT id, cid, ease, ivl, lastIvl, factor, time, type
			FROM revlog ORDER BY id`
		);

		// The media list: name → zip entry
		let mediaNames = new Map();
		if (files.media) {
			const media = unpack(files.media);
			mediaNames =
				media[0] === 0x7b // "{": JSON, { "0": "name" }
					? new Map(
							Object.entries(parseJson(media, {})).map(
								([index, name]) => [name, index]
							)
						)
					: mediaFromProto(media);
		}
		const getMedia = (name) => {
			const entry = mediaNames.get(name);
			if (entry === undefined) return null;
			const file = unzipSync(bytes, {
				filter: (f) => f.name === entry,
			})[entry];
			return file ? unpack(file) : null;
		};

		return {
			crt: col?.crt ?? 0,
			rollover: Number.isInteger(rollover) ? rollover : null,
			decks,
			noteTypes,
			notes,
			cards,
			revlog,
			mediaNames: [...mediaNames.keys()],
			getMedia,
		};
	} finally {
		db.close();
	}
}
