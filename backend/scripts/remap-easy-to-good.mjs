#!/usr/bin/env node
// One-time v10 migration: reviews graded Easy were stored as `ease` 4; the
// grade is now Good, `ease` 3 (see src/services/grades.js). This rewrites
// every review log file (users/{id}/reviews/YYYY-MM.json) that has a 4.
//
//   node backend/scripts/remap-easy-to-good.mjs           # dry run: counts only
//   node backend/scripts/remap-easy-to-good.mjs --apply   # rewrite the files
//
// Uses the AWS CLI with your default credentials. Each file is written back
// only if it hasn't changed since it was read (If-Match on its ETag), so a
// review saved meanwhile isn't lost: rerun to pick up any file that was
// skipped. The bucket is versioned, so earlier versions stay recoverable.
// Reviews still nested in a data.json (data from before the review log,
// never opened since) are remapped the same way.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BUCKET = 'spaced-rep-flashcards-data';
const FROM = 4;
const TO = 3;
const apply = process.argv.includes('--apply');

const aws = (...args) =>
	execFileSync('aws', [...args, '--output', 'json'], {
		encoding: 'utf8',
		maxBuffer: 256 * 1024 * 1024,
	});

function listKeys(prefix) {
	const keys = [];
	let token;
	do {
		const page = JSON.parse(
			aws(
				's3api',
				'list-objects-v2',
				'--bucket',
				BUCKET,
				'--prefix',
				prefix,
				...(token ? ['--continuation-token', token] : [])
			) || '{}'
		);
		(page.Contents || []).forEach((o) => keys.push(o.Key));
		token = page.NextContinuationToken;
	} while (token);
	return keys;
}

const dir = mkdtempSync(join(tmpdir(), 'remap-ease-'));
function getObject(key) {
	const file = join(dir, 'object.json');
	const meta = JSON.parse(
		aws('s3api', 'get-object', '--bucket', BUCKET, '--key', key, file)
	);
	return { etag: meta.ETag, body: readFileSync(file, 'utf8') };
}

// Write back only if unchanged since read
function put(key, json, etag) {
	const out = join(dir, 'out.json');
	writeFileSync(out, JSON.stringify(json));
	try {
		aws(
			's3api',
			'put-object',
			'--bucket',
			BUCKET,
			'--key',
			key,
			'--body',
			out,
			'--content-type',
			'application/json',
			'--if-match',
			etag
		);
		written++;
	} catch (error) {
		skipped.push(key);
		console.error(`  not written (changed since read?): ${error.message}`);
	}
}

const keys = listKeys('users/');
const reviewFiles = keys.filter((k) => /\/reviews\/\d{4}-\d{2}\.json$/.test(k));
const dataFiles = keys.filter((k) => /^users\/[^/]+\/data\.json$/.test(k));

const easeCounts = {};
let filesToChange = 0;
let reviewsToChange = 0;
let written = 0;
const skipped = [];

try {
	for (const key of reviewFiles) {
		const { etag, body } = getObject(key);
		const log = JSON.parse(body);
		let changed = 0;
		const reviews = (log.reviews || []).map((review) => {
			if (review.type === 'reschedule') return review;
			easeCounts[review.ease] = (easeCounts[review.ease] || 0) + 1;
			if (review.ease !== FROM) return review;
			changed++;
			return { ...review, ease: TO };
		});
		if (!changed) continue;
		filesToChange++;
		reviewsToChange += changed;
		console.log(`${key}: ${changed} review(s) ${FROM} → ${TO}`);
		if (apply) put(key, { ...log, reviews }, etag);
	}

	for (const key of dataFiles) {
		const { etag, body } = getObject(key);
		const data = JSON.parse(body);
		let changed = 0;
		const decks = (data.decks || []).map((deck) => ({
			...deck,
			cards: (deck.cards || []).map((card) => {
				if (!card.reviews?.length) return card;
				return {
					...card,
					reviews: card.reviews.map((review) => {
						easeCounts[review.ease] =
							(easeCounts[review.ease] || 0) + 1;
						if (review.ease !== FROM) return review;
						changed++;
						return { ...review, ease: TO };
					}),
				};
			}),
		}));
		if (!changed) continue;
		filesToChange++;
		reviewsToChange += changed;
		console.log(`${key}: ${changed} nested review(s) ${FROM} → ${TO}`);
		if (apply) put(key, { ...data, decks }, etag);
	}
} finally {
	rmSync(dir, { recursive: true, force: true });
}

console.log(
	`\n${reviewFiles.length} review file(s) read. Grades seen:`,
	easeCounts
);
console.log(
	`${reviewsToChange} review(s) in ${filesToChange} file(s) ${apply ? 'to rewrite' : 'would change'}.`
);
if (apply) {
	console.log(`${written} file(s) written, ${skipped.length} skipped.`);
	if (skipped.length) console.log('Rerun to retry:', skipped);
} else {
	console.log('Dry run: nothing written. Rerun with --apply to rewrite.');
}
