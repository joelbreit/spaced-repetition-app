import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { useAppData } from '../contexts/AppDataContext';
import { useDeckOperations } from '../hooks/useDeckOperations';
import { useNotification } from '../hooks/useNotification';
import { getScheduler, SCHEDULERS } from '../services/schedulers';
import { decksUnder } from '../services/folderTree';
import ContainerIcon from './ContainerIcon';

const plural = (n, word) =>
	`${n.toLocaleString()} ${n === 1 ? word : `${word}s`}`;

// A checkbox that can show "some" as well as yes and no
function TriCheckbox({ checked, indeterminate, ...props }) {
	const ref = useRef(null);
	useEffect(() => {
		if (ref.current) ref.current.indeterminate = indeterminate;
	}, [indeterminate]);
	return (
		<input
			ref={ref}
			type="checkbox"
			checked={checked}
			className="h-4 w-4 shrink-0 rounded border-gray-300 dark:border-slate-600 text-teal-600 focus:ring-teal-500 disabled:opacity-40"
			{...props}
		/>
	);
}

// The folders above this one, nearest first
function ancestorsOf(folders, folderId) {
	const byId = new Map(folders.map((f) => [f.folderId, f]));
	const found = [];
	let id = byId.get(folderId)?.parentFolderId;
	while (id && !found.includes(id)) {
		found.push(id);
		id = byId.get(id)?.parentFolderId;
	}
	return found;
}

/**
 * Switch the scheduler of many decks at once: pick decks and folders in a
 * tree, and a scheduler. Opens with everything under `initialFolderId`
 * ticked (null: every deck).
 */
export default function SwitchSchedulerModal({
	initialFolderId = null,
	onClose,
}) {
	const { appData } = useAppData();
	const { setDecksScheduler } = useDeckOperations();
	const { showSuccess } = useNotification();

	const folders = useMemo(() => appData.folders || [], [appData.folders]);
	const decks = useMemo(() => appData.decks || [], [appData.decks]);

	const [selected, setSelected] = useState(
		() => new Set(decksUnder(appData, initialFolderId).map((d) => d.deckId))
	);
	const [expanded, setExpanded] = useState(
		() =>
			new Set(
				initialFolderId ? ancestorsOf(folders, initialFolderId) : []
			)
	);
	// The first scheduler some ticked deck doesn't use yet
	const [schedulerId, setSchedulerId] = useState(() => {
		const ticked = decksUnder(appData, initialFolderId);
		const used = new Set(ticked.map((d) => getScheduler(d).id));
		return (
			Object.keys(SCHEDULERS).find(
				(id) => !(used.size === 1 && used.has(id))
			) ?? getScheduler(null).id
		);
	});
	const scheduler = SCHEDULERS[schedulerId];

	// Deck ids under each folder, at any depth
	const deckIdsByFolder = useMemo(
		() =>
			new Map(
				folders.map((f) => [
					f.folderId,
					decksUnder(appData, f.folderId).map((d) => d.deckId),
				])
			),
		[appData, folders]
	);

	const chosen = decks.filter((d) => selected.has(d.deckId));
	const changing = chosen.filter((d) => getScheduler(d).id !== schedulerId);
	const already = chosen.length - changing.length;

	const setMany = (deckIds, on) =>
		setSelected((prev) => {
			const next = new Set(prev);
			deckIds.forEach((id) => (on ? next.add(id) : next.delete(id)));
			return next;
		});

	const toggleExpanded = (folderId) =>
		setExpanded((prev) => {
			const next = new Set(prev);
			if (next.has(folderId)) next.delete(folderId);
			else next.add(folderId);
			return next;
		});

	const tickState = (deckIds) => {
		const count = deckIds.filter((id) => selected.has(id)).length;
		return {
			checked: deckIds.length > 0 && count === deckIds.length,
			indeterminate: count > 0 && count < deckIds.length,
		};
	};

	const handleApply = () => {
		if (changing.length === 0) return;
		setDecksScheduler(
			changing.map((d) => d.deckId),
			schedulerId
		);
		showSuccess(
			`Their cards now come back when ${scheduler.label} says. Every card keeps its progress, and you can switch back any time.`,
			`${plural(changing.length, 'deck')} now use${changing.length === 1 ? 's' : ''} ${scheduler.label}`
		);
		onClose();
	};

	const renderLevel = (parentFolderId, depth) => {
		const childFolders = folders.filter(
			(f) => (f.parentFolderId ?? null) === parentFolderId
		);
		const childDecks = decks.filter(
			(d) => (d.parentFolderId ?? null) === parentFolderId
		);
		const indent = { paddingLeft: `${depth * 1.25 + 0.5}rem` };

		return (
			<>
				{childFolders.map((folder) => {
					const deckIds = deckIdsByFolder.get(folder.folderId) || [];
					const open = expanded.has(folder.folderId);
					const ticked = deckIds.filter((id) =>
						selected.has(id)
					).length;
					return (
						<li key={folder.folderId}>
							<div
								className="flex items-center gap-2 py-1.5 pr-3 rounded-lg hover:bg-gray-50 dark:hover:bg-slate-700/50"
								style={indent}
							>
								<button
									type="button"
									onClick={() =>
										toggleExpanded(folder.folderId)
									}
									aria-expanded={open}
									aria-label={`${open ? 'Collapse' : 'Expand'} ${folder.folderName}`}
									className="p-0.5 rounded text-gray-400 hover:text-gray-700 dark:hover:text-slate-200"
								>
									<ChevronRight
										className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`}
									/>
								</button>
								<label className="flex flex-1 min-w-0 items-center gap-2 cursor-pointer">
									<TriCheckbox
										{...tickState(deckIds)}
										disabled={deckIds.length === 0}
										onChange={(e) =>
											setMany(deckIds, e.target.checked)
										}
									/>
									<ContainerIcon
										name={folder.folderSymbol}
										isFolder
										className="h-4 w-4 shrink-0 text-gray-500 dark:text-slate-400"
									/>
									<span className="truncate font-medium text-gray-900 dark:text-slate-100">
										{folder.folderName}
									</span>
								</label>
								<span className="shrink-0 text-xs text-gray-500 dark:text-slate-400">
									{deckIds.length === 0
										? 'no decks'
										: `${ticked} of ${plural(deckIds.length, 'deck')}`}
								</span>
							</div>
							{open && (
								<ul>
									{renderLevel(folder.folderId, depth + 1)}
								</ul>
							)}
						</li>
					);
				})}
				{childDecks.map((deck) => {
					const current = getScheduler(deck);
					return (
						<li key={deck.deckId}>
							<label
								className="flex items-center gap-2 py-1.5 pr-3 rounded-lg cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-700/50"
								style={{
									paddingLeft: `${depth * 1.25 + 2}rem`,
								}}
							>
								<TriCheckbox
									checked={selected.has(deck.deckId)}
									indeterminate={false}
									onChange={(e) =>
										setMany([deck.deckId], e.target.checked)
									}
								/>
								<ContainerIcon
									name={deck.deckSymbol}
									className="h-4 w-4 shrink-0 text-gray-500 dark:text-slate-400"
								/>
								<span className="truncate text-gray-800 dark:text-slate-200">
									{deck.deckName}
								</span>
								{deck.isArchived && (
									<span className="shrink-0 text-xs text-gray-400 dark:text-slate-500">
										archived
									</span>
								)}
								<span
									className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
										current.id === schedulerId
											? 'bg-teal-50 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300'
											: 'bg-gray-100 text-gray-600 dark:bg-slate-700 dark:text-slate-300'
									}`}
								>
									{current.label}
								</span>
							</label>
						</li>
					);
				})}
			</>
		);
	};

	const allIds = decks.map((d) => d.deckId);

	return (
		<div
			className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4"
			onClick={(e) => e.target === e.currentTarget && onClose()}
			onKeyDown={(e) => e.key === 'Escape' && onClose()}
		>
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby="switch-scheduler-title"
				className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-gray-100 dark:border-slate-700 w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col animate-scale-in"
			>
				<div className="flex items-center gap-3 px-6 py-4 border-b border-gray-200 dark:border-slate-700 bg-gray-50/50 dark:bg-slate-900/50">
					<h2
						id="switch-scheduler-title"
						className="text-xl font-bold text-gray-900 dark:text-slate-100"
					>
						Change scheduler
					</h2>
					<button
						type="button"
						onClick={onClose}
						className="ml-auto p-2 text-gray-400 hover:text-gray-600 dark:hover:text-slate-300 transition-colors rounded-lg hover:bg-gray-200 dark:hover:bg-slate-700"
						aria-label="Close"
					>
						<X className="h-5 w-5" />
					</button>
				</div>

				<div className="px-6 pt-5 space-y-3">
					<div
						role="radiogroup"
						aria-label="Scheduler"
						className="inline-flex rounded-xl bg-gray-100 dark:bg-slate-900/60 p-1"
					>
						{Object.values(SCHEDULERS).map((s) => (
							<button
								key={s.id}
								type="button"
								role="radio"
								aria-checked={s.id === schedulerId}
								onClick={() => setSchedulerId(s.id)}
								className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${
									s.id === schedulerId
										? 'bg-white dark:bg-slate-700 text-gray-900 dark:text-slate-100 shadow-sm'
										: 'text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200'
								}`}
							>
								{s.label}
							</button>
						))}
					</div>
					<p className="text-sm text-gray-600 dark:text-slate-400">
						{scheduler.description} Every card keeps its progress
						under each scheduler, so you can switch back any time.
					</p>
				</div>

				<div className="flex items-center gap-2 px-6 pt-4 pb-2 text-sm">
					<label className="flex items-center gap-2 cursor-pointer font-medium text-gray-700 dark:text-slate-300">
						<TriCheckbox
							{...tickState(allIds)}
							disabled={allIds.length === 0}
							onChange={(e) => setMany(allIds, e.target.checked)}
						/>
						All decks
					</label>
					<span className="ml-auto text-xs text-gray-500 dark:text-slate-400">
						{selected.size} of {plural(allIds.length, 'deck')}{' '}
						ticked
					</span>
				</div>

				<div className="flex-1 overflow-y-auto px-4 pb-4 min-h-[8rem]">
					{allIds.length === 0 ? (
						<p className="px-2 py-6 text-center text-sm text-gray-500 dark:text-slate-400">
							No decks yet.
						</p>
					) : (
						<ul className="text-sm">{renderLevel(null, 0)}</ul>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-3 px-6 py-4 border-t border-gray-200 dark:border-slate-700 bg-gray-50/50 dark:bg-slate-900/50">
					<p
						className="text-sm text-gray-600 dark:text-slate-400"
						aria-live="polite"
					>
						{chosen.length === 0
							? 'Tick the decks to switch.'
							: changing.length === 0
								? `${chosen.length === 1 ? 'It' : 'They'} already use${chosen.length === 1 ? 's' : ''} ${scheduler.label}.`
								: `${plural(changing.length, 'deck')} switch${changing.length === 1 ? 'es' : ''} to ${scheduler.label}${already ? ` · ${already} already use${already === 1 ? 's' : ''} it` : ''}.`}
					</p>
					<div className="flex gap-3 ml-auto">
						<button
							type="button"
							onClick={onClose}
							className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200"
						>
							Cancel
						</button>
						<button
							type="button"
							onClick={handleApply}
							disabled={changing.length === 0}
							className="px-5 py-2.5 bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-medium rounded-xl shadow-lg transition-all duration-200 disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed"
						>
							{changing.length === 0
								? 'Switch'
								: `Switch ${plural(changing.length, 'deck')}`}
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}
