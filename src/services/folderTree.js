// Walking the folder tree: folders and decks point up with `parentFolderId`
// (null at the top level).

/**
 * The ids of the folders under this one, at any depth, not counting itself.
 * @param {Object} data - app data with `folders`
 * @param {string|null} folderId - null for the top level (every folder)
 */
export function folderIdsUnder(data, folderId) {
	const folders = data?.folders || [];
	if (!folderId) return folders.map((f) => f.folderId);
	const found = [];
	const seen = new Set([folderId]);
	const queue = [folderId];
	while (queue.length) {
		const parent = queue.shift();
		folders.forEach((f) => {
			if (f.parentFolderId === parent && !seen.has(f.folderId)) {
				seen.add(f.folderId);
				found.push(f.folderId);
				queue.push(f.folderId);
			}
		});
	}
	return found;
}

/**
 * The decks in this folder and its folders, at any depth.
 * @param {Object} data - app data with `folders` and `decks`
 * @param {string|null} folderId - null for the top level (every deck)
 */
export function decksUnder(data, folderId) {
	const decks = data?.decks || [];
	if (!folderId) return decks;
	const inside = new Set([folderId, ...folderIdsUnder(data, folderId)]);
	return decks.filter((d) => inside.has(d.parentFolderId));
}
