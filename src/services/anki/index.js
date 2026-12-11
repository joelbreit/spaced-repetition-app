// Export to Anki in the browser. Loaded on demand (it brings sql.js, its
// WebAssembly and marked), so the app doesn't pay for it until used.

import initSqlJs from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
// marked's browser build isn't in its package exports, so by path
import markedSource from '../../../node_modules/marked/lib/marked.umd.js?raw';
import cardScriptSource from './cardScript.js?raw';
import { buildAnkiExport } from './export';
import { writeAnkiPackage } from './package';

let sqlPromise;
const loadSql = () =>
	(sqlPromise ||= initSqlJs({ locateFile: () => sqlWasmUrl }).catch(
		(error) => {
			sqlPromise = null;
			throw error;
		}
	));

const fileBase = (name) =>
	(name || 'flashcards')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60) || 'flashcards';

/**
 * A deck, a folder or everything as an Anki package
 * @param {Object} data - app data
 * @param {{ folderId?: string, deckId?: string }} scope - neither: everything
 * @param {(name: string) => Promise<Blob>} getImage - image bytes
 * @returns {Promise<{ blob: Blob, fileName: string, notices: string[],
 *   counts: { cards: number, reviews: number } }>}
 */
export async function exportToAnki(data, scope, getImage) {
	const now = Date.now();
	const built = buildAnkiExport(data, scope, { now });
	if (built.cards.length === 0) {
		throw new Error('There are no cards to export');
	}
	const bytes = await writeAnkiPackage(built, {
		SQL: await loadSql(),
		cardScript: `${markedSource}\n${cardScriptSource}`,
		getImage,
		now,
	});

	let name = 'flashcards';
	if (scope.deckId) {
		name = data.decks.find((d) => d.deckId === scope.deckId)?.deckName;
	} else if (scope.folderId) {
		name = data.folders.find(
			(f) => f.folderId === scope.folderId
		)?.folderName;
	}
	return {
		blob: new Blob([bytes], { type: 'application/octet-stream' }),
		fileName: `${fileBase(name)}.apkg`,
		notices: built.notices,
		counts: { cards: built.cards.length, reviews: built.revlog.length },
	};
}
