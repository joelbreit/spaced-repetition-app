// sql.js and its WebAssembly, loaded once and only when an Anki export or
// import needs them

import initSqlJs from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';

let sqlPromise;
export const loadSql = () =>
	(sqlPromise ||= initSqlJs({ locateFile: () => sqlWasmUrl }).catch(
		(error) => {
			sqlPromise = null;
			throw error;
		}
	));
