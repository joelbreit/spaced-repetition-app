// Import from Anki in the browser: read a package and get its images ready.
// Loaded on demand (it brings sql.js and a zstd decoder).

import { decompress } from 'fzstd';
import { prepareNamedImage } from '../media';
import { ankiImageNames } from './import';
import { loadSql } from './loadSql';
import { readAnkiPackage } from './read';

export { planAnkiImport } from './import';

const IMAGE_TYPES = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	webp: 'image/webp',
	svg: 'image/svg+xml',
};

/**
 * Read an Anki package (.apkg or .colpkg) and prepare the images its notes
 * use that the app doesn't have yet
 * @param {File} file
 * @returns {Promise<{ col: Object, images: Map<string, { blob, name }>,
 *   problems: string[] }>} images: Anki's name → the image as the app will
 *   store it; problems: images that couldn't be used
 */
export async function readAnkiFile(file) {
	const bytes = new Uint8Array(await file.arrayBuffer());
	const col = readAnkiPackage(bytes, { SQL: await loadSql(), decompress });
	const images = new Map();
	const problems = [];
	for (const name of ankiImageNames(col)) {
		const data = col.getMedia(name);
		const type = IMAGE_TYPES[name.split('.').pop().toLowerCase()];
		if (!data || !type) continue;
		try {
			images.set(
				name,
				await prepareNamedImage(new Blob([data], { type }))
			);
		} catch (error) {
			problems.push(`Image "${name}" was left out: ${error.message}`);
		}
	}
	return { col, images, problems };
}
