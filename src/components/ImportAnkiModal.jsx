import { useRef, useState } from 'react';
import {
	AlertTriangle,
	ArrowRight,
	Check,
	FileUp,
	Loader2,
	Trash2,
	X,
} from 'lucide-react';
import { useAppData } from '../contexts/AppDataContext';
import { storeImage } from '../services/media';

const MAX_LISTED = 50;

const plural = (n, word, many = `${word}s`) =>
	`${n.toLocaleString()} ${n === 1 ? word : many}`;

const oneLine = (text = '') => text.replace(/\s+/g, ' ').trim();

const clip = (text = '', length = 120) => {
	const line = oneLine(text);
	return line.length > length ? `${line.slice(0, length)}…` : line;
};

// Before and after, from a little before where they first differ
function aroundChange(before, after, context = 40, length = 100) {
	const a = oneLine(before);
	const b = oneLine(after);
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	const start = Math.max(0, i - context);
	const cut = (s) =>
		`${start > 0 ? '…' : ''}${s.slice(start, start + length)}${s.length > start + length ? '…' : ''}` ||
		'(empty)';
	return [cut(a), cut(b)];
}

function summaryLines(s, imageCount) {
	return [
		s.reviewsAdded
			? `${plural(s.reviewsAdded, 'review')} made in Anki, on ${plural(s.cardsWithReviews, 'card')}`
			: null,
		s.scheduled
			? `${plural(s.scheduled, 'card')} take${s.scheduled === 1 ? 's' : ''} Anki's due date and interval`
			: null,
		s.notesCreated
			? `${plural(s.notesCreated, 'new note')} from Anki`
			: null,
		s.cardsCreated ? `${plural(s.cardsCreated, 'new card')}` : null,
		s.decksCreated.length
			? `New ${s.decksCreated.length === 1 ? 'deck' : 'decks'}: ${s.decksCreated.join(', ')}${s.foldersCreated ? ` (${plural(s.foldersCreated, 'new folder')})` : ''}`
			: null,
		s.notesUpdated
			? `${plural(s.notesUpdated, 'note')} edited or retagged in Anki`
			: null,
		s.flagsChanged
			? `${plural(s.flagsChanged, 'card')} flagged or unflagged`
			: null,
		s.starsChanged
			? `${plural(s.starsChanged, 'note')} starred or unstarred (Anki's "marked" tag)`
			: null,
		s.suspensionsChanged
			? `${plural(s.suspensionsChanged, 'card')} suspended or unsuspended in Anki: remembered for the next export, though cards here don't skip reviews when suspended yet`
			: null,
		imageCount ? plural(imageCount, 'image') : null,
	].filter(Boolean);
}

const nothingToDo = (s) =>
	!s.reviewsAdded &&
	!s.scheduled &&
	!s.notesCreated &&
	!s.cardsCreated &&
	!s.notesUpdated &&
	!s.flagsChanged &&
	!s.starsChanged &&
	!s.suspensionsChanged &&
	!s.deletedCards.length;

/**
 * Bring progress made in Anki back: read an .apkg (or .colpkg) exported
 * from Anki, show what it changes, then apply it (services/anki/import.js)
 */
export default function ImportAnkiModal({ onClose }) {
	const { appData, setAppData } = useAppData();
	const [step, setStep] = useState('input'); // input | checking | preview | importing | done
	const [dragging, setDragging] = useState(false);
	const [result, setResult] = useState(null);
	const fileInputRef = useRef(null);

	const check = async (file) => {
		setStep('checking');
		try {
			// sql.js and the zstd decoder load only now
			const { readAnkiFile, planAnkiImport } =
				await import('../services/anki/importFile');
			const { col, images, problems } = await readAnkiFile(file);
			const imageNames = new Map(
				[...images].map(([ankiName, p]) => [ankiName, p.name])
			);
			const now = Date.now();
			const preview = planAnkiImport(appData, col, { now, imageNames });
			setResult({
				col,
				images,
				imageNames,
				planAnkiImport,
				summary: preview.summary,
				imagesUsed: preview.imagesUsed,
				warnings: [...problems, ...preview.notices],
			});
			setStep('preview');
		} catch (error) {
			setResult({ error: error.message });
			setStep('preview');
		}
	};

	const runImport = async () => {
		setStep('importing');
		const uploads = [];
		for (const prepared of result.images.values()) {
			if (!result.imagesUsed.has(prepared.name)) continue;
			const { uploaded } = await storeImage(prepared);
			uploads.push(uploaded);
		}
		let summary = result.summary;
		setAppData((prev) => {
			const applied = result.planAnkiImport(prev, result.col, {
				now: Date.now(),
				imageNames: result.imageNames,
			});
			summary = applied.summary;
			return applied.data;
		});
		const settled = await Promise.allSettled(uploads);
		const failed = settled.filter((s) => s.status === 'rejected').length;
		setResult((r) => ({ ...r, summary, failedUploads: failed }));
		setStep('done');
	};

	const busy = step === 'checking' || step === 'importing';
	const summary = result?.summary;
	const lines = summary ? summaryLines(summary, result.imagesUsed.size) : [];

	return (
		<div
			className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4"
			onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
			onKeyDown={(e) => e.key === 'Escape' && !busy && onClose()}
		>
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby="import-anki-title"
				className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-gray-100 dark:border-slate-700 w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col animate-scale-in"
			>
				<div className="flex items-center gap-3 px-6 py-4 border-b border-gray-200 dark:border-slate-700 bg-gray-50/50 dark:bg-slate-900/50">
					<h2
						id="import-anki-title"
						className="text-xl font-bold text-gray-900 dark:text-slate-100"
					>
						Import from Anki
					</h2>
					<button
						type="button"
						onClick={onClose}
						disabled={busy}
						className="ml-auto p-2 text-gray-400 hover:text-gray-600 dark:hover:text-slate-300 transition-colors rounded-lg hover:bg-gray-200 dark:hover:bg-slate-700 disabled:opacity-50"
						aria-label="Close"
					>
						<X className="h-5 w-5" />
					</button>
				</div>

				<div className="flex-1 overflow-y-auto p-6 space-y-5">
					{(step === 'input' || step === 'checking') && (
						<>
							<div className="space-y-2 text-sm text-gray-600 dark:text-slate-400">
								<p>
									Brings back what you did in Anki: reviews,
									due dates, edits, flags and new notes. Cards
									you exported from here are matched up, and
									Anki's changes win where they're newer.
									Nothing is deleted.
								</p>
								<p>
									In Anki, choose{' '}
									<strong className="text-gray-800 dark:text-slate-200">
										File → Export
									</strong>
									, "Anki Deck Package (.apkg)" and the decks,
									with{' '}
									<strong className="text-gray-800 dark:text-slate-200">
										Include scheduling information
									</strong>{' '}
									and{' '}
									<strong className="text-gray-800 dark:text-slate-200">
										Include media
									</strong>{' '}
									on. A collection backup (.colpkg) works too.
								</p>
							</div>

							<button
								type="button"
								onClick={() => fileInputRef.current?.click()}
								onDragOver={(e) => {
									e.preventDefault();
									setDragging(true);
								}}
								onDragLeave={() => setDragging(false)}
								onDrop={(e) => {
									e.preventDefault();
									setDragging(false);
									const file = e.dataTransfer.files?.[0];
									if (file) check(file);
								}}
								disabled={busy}
								className={`w-full flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 transition-colors duration-200 ${
									dragging
										? 'border-teal-500 bg-teal-50 dark:bg-teal-900/20'
										: 'border-gray-200 dark:border-slate-700 hover:border-teal-400 hover:bg-gray-50 dark:hover:bg-slate-700/40'
								}`}
							>
								{step === 'checking' ? (
									<Loader2 className="h-8 w-8 animate-spin text-teal-500" />
								) : (
									<FileUp className="h-8 w-8 text-gray-400 dark:text-slate-500" />
								)}
								<span className="font-medium text-gray-700 dark:text-slate-200">
									{step === 'checking'
										? 'Reading the Anki package…'
										: 'Choose or drop an .apkg or .colpkg file'}
								</span>
							</button>
							<input
								ref={fileInputRef}
								type="file"
								accept=".apkg,.colpkg"
								className="hidden"
								onChange={(e) => {
									const file = e.target.files?.[0];
									e.target.value = '';
									if (file) check(file);
								}}
							/>
						</>
					)}

					{(step === 'preview' ||
						step === 'importing' ||
						step === 'done') &&
						result && (
							<div className="space-y-4">
								{result.error ? (
									<p className="flex gap-2 font-semibold text-red-700 dark:text-red-300">
										<AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
										{result.error}
									</p>
								) : step === 'done' ? (
									<p className="flex items-center gap-2 font-semibold text-teal-700 dark:text-teal-300">
										<Check className="h-5 w-5" />
										Imported
									</p>
								) : nothingToDo(summary) ? (
									<p className="font-semibold text-gray-900 dark:text-slate-100">
										Nothing to import: everything in this
										package is here already.
									</p>
								) : (
									<p className="font-semibold text-gray-900 dark:text-slate-100">
										Ready to import:
									</p>
								)}

								{lines.length > 0 && (
									<ul className="list-disc pl-6 text-gray-700 dark:text-slate-300">
										{lines.map((line) => (
											<li key={line}>{line}</li>
										))}
									</ul>
								)}

								{summary?.textChanges.length > 0 &&
									step !== 'done' && (
										<details className="rounded-xl border border-gray-200 dark:border-slate-700 p-3 text-sm">
											<summary className="cursor-pointer font-medium text-gray-700 dark:text-slate-300">
												Text changed in Anki
											</summary>
											<ul className="mt-2 space-y-2">
												{summary.textChanges
													.slice(0, MAX_LISTED)
													.map((change, i) => {
														const [before, after] =
															aroundChange(
																change.before,
																change.after
															);
														return (
															<li
																key={i}
																className="flex flex-wrap items-baseline gap-x-2 text-gray-600 dark:text-slate-400"
															>
																<span className="break-words">
																	{before}
																</span>
																<ArrowRight className="h-3.5 w-3.5 shrink-0 self-center" />
																<span className="break-words text-gray-900 dark:text-slate-100">
																	{after}
																</span>
															</li>
														);
													})}
												{summary.textChanges.length >
													MAX_LISTED && (
													<li>
														…and{' '}
														{summary.textChanges
															.length -
															MAX_LISTED}{' '}
														more
													</li>
												)}
											</ul>
										</details>
									)}

								{summary?.deletedCards.length > 0 && (
									<div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-sm text-red-700 dark:text-red-300">
										<p className="flex items-center gap-2 font-semibold">
											<Trash2 className="h-4 w-4 shrink-0" />
											{step === 'done'
												? 'Deleted'
												: 'Deletes'}{' '}
											{plural(
												summary.deletedCards.length,
												'cloze card'
											)}{' '}
											whose number was taken out of the
											text in Anki, with review history
										</p>
										{step !== 'done' && (
											<ul className="mt-2 list-disc space-y-0.5 pl-6">
												{summary.deletedCards
													.slice(0, MAX_LISTED)
													.map((card, i) => (
														<li
															key={i}
															className="break-words"
														>
															{clip(card.front)}
														</li>
													))}
											</ul>
										)}
									</div>
								)}

								{step === 'done' &&
									result.failedUploads > 0 && (
										<p className="text-sm text-orange-600 dark:text-orange-400">
											{plural(
												result.failedUploads,
												'image'
											)}{' '}
											couldn't be uploaded yet; they're
											kept on this device and uploaded
											next time.
										</p>
									)}

								{result.warnings?.length > 0 && (
									<ul className="space-y-1 text-sm text-amber-700 dark:text-amber-300">
										{result.warnings.map((warning, i) => (
											<li key={i} className="flex gap-2">
												<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
												<span className="min-w-0 break-words">
													{warning}
												</span>
											</li>
										))}
									</ul>
								)}
							</div>
						)}
				</div>

				<div className="flex flex-wrap items-center gap-3 px-6 py-4 border-t border-gray-200 dark:border-slate-700 bg-gray-50/50 dark:bg-slate-900/50">
					{step === 'preview' && summary && !nothingToDo(summary) && (
						<button
							type="button"
							onClick={runImport}
							className="px-6 py-3 bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-semibold rounded-xl shadow-lg hover:shadow-xl transform hover:-translate-y-0.5 transition-all duration-200"
						>
							Import
						</button>
					)}
					{step === 'importing' && (
						<span className="inline-flex items-center gap-2 text-sm text-teal-700 dark:text-teal-300">
							<Loader2 className="h-4 w-4 animate-spin" />
							Importing…
						</span>
					)}
					{step === 'preview' && (
						<button
							type="button"
							onClick={() => {
								setResult(null);
								setStep('input');
							}}
							className="px-6 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-semibold rounded-xl transition-colors duration-200"
						>
							Back
						</button>
					)}
					<button
						type="button"
						onClick={onClose}
						disabled={busy}
						className="ml-auto px-6 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-semibold rounded-xl transition-colors duration-200 disabled:opacity-50"
					>
						{step === 'done' ? 'Close' : 'Cancel'}
					</button>
				</div>
			</div>
		</div>
	);
}
