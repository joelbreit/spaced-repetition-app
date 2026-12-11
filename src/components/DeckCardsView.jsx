import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
	Plus,
	Play,
	ArrowLeft,
	Search,
	BookOpen,
	Copy,
	Target,
	BarChart3,
	ArrowUpDown,
	ArrowUp,
	ArrowDown,
	Filter,
	X,
	FolderPlus,
	Folder,
	FileUp,
	FileText,
	CheckSquare,
	FolderInput,
	Trash2,
	Download,
	FileOutput,
	CalendarClock,
} from 'lucide-react';
import { useNotification } from '../hooks/useNotification';
import { useAppData } from '../contexts/AppDataContext';
import { useDeckOperations } from '../hooks/useDeckOperations';
import { useExportPack } from '../hooks/useExportPack';
import { useExportAnki } from '../hooks/useExportAnki';
import { getScheduler, SCHEDULERS } from '../services/schedulers';
import {
	calculateLearningStrength,
	getPerDayReviewRate,
	getReps,
	isReviewed,
} from '../services/cardCalculations';
import { canReverse } from '../services/notes';
import NewCardModal from './NewCardModal';
import { parseCardImport } from '../services/importCards';
import { clozeOrds } from '../services/cloze';
import CardListItem from './CardListItem';
import { MoveCardsDialog, DeleteCardsDialog } from './CardSelectionDialogs';
import Breadcrumbs from './Breadcrumbs';
import ContainerIcon from './ContainerIcon';
import { getContainerColor } from '../config/containerColors';

export default function DeckCardsView({ onEditCard, onStartReview }) {
	const { deckId } = useParams();
	const navigate = useNavigate();
	const { appData } = useAppData();
	const {
		addCard,
		addClozeNote,
		deleteCard,
		toggleCardFlag,
		toggleCardStar,
		duplicateCardsReversed,
		moveDeck,
		setDeckScheduler,
		moveCards,
		deleteCards,
	} = useDeckOperations();
	const { showConfirmation, showSuccess, showError } = useNotification();
	const { exportPack, exporting } = useExportPack();
	const { exportAnki, exportingAnki } = useExportAnki();

	// 'basic' (front/back) or 'cloze'; kept while the page is open
	const [newCardType, setNewCardType] = useState('basic');
	const [showNewCardForm, setShowNewCardForm] = useState(false);
	const [cardSearchTerm, setCardSearchTerm] = useState('');
	const [sortBy, setSortBy] = useState('default');
	const [sortDirection, setSortDirection] = useState('desc');
	const [filterBy, setFilterBy] = useState('all');
	const [showMoveDialog, setShowMoveDialog] = useState(false);
	const [selectionMode, setSelectionMode] = useState(false);
	const [selectedIds, setSelectedIds] = useState(() => new Set());
	const [lastToggledId, setLastToggledId] = useState(null);
	const [bulkDialog, setBulkDialog] = useState(null); // 'move' | 'delete' | null

	const selectedDeck = appData.decks?.find((d) => d.deckId === deckId);

	// Get sorted and filtered cards
	const getSortedAndFilteredCards = () => {
		if (!selectedDeck) return [];

		let cards = [...selectedDeck.cards];

		// Apply search filter
		if (cardSearchTerm) {
			const searchLower = cardSearchTerm.toLowerCase();
			cards = cards.filter(
				(card) =>
					card.front.toLowerCase().includes(searchLower) ||
					card.back.toLowerCase().includes(searchLower)
			);
		}

		// Apply category filter
		switch (filterBy) {
			case 'new':
				cards = cards.filter((card) => !isReviewed(card));
				break;
			case 'due':
				cards = cards.filter(
					(card) => card.whenDue <= Date.now() && isReviewed(card)
				);
				break;
			case 'learned':
				cards = cards.filter(
					(card) => isReviewed(card) && card.whenDue > Date.now()
				);
				break;
			case 'flagged':
				cards = cards.filter((card) => card.isFlagged);
				break;
			case 'starred':
				cards = cards.filter((card) => card.isStarred);
				break;
			default:
				break;
		}

		// Apply sorting
		if (sortBy !== 'default') {
			cards.sort((a, b) => {
				let aValue, bValue;

				switch (sortBy) {
					case 'reviews':
						aValue = getReps(a);
						bValue = getReps(b);
						break;
					case 'mastery':
						aValue = calculateLearningStrength(a);
						bValue = calculateLearningStrength(b);
						break;
					case 'burden':
						aValue = getPerDayReviewRate(a);
						bValue = getPerDayReviewRate(b);
						break;
					default:
						return 0;
				}

				if (sortDirection === 'asc') {
					return aValue - bValue;
				} else {
					return bValue - aValue;
				}
			});
		}

		return cards;
	};

	const sortedAndFilteredCards = getSortedAndFilteredCards();

	// --- Multi-select ---------------------------------------------------
	// Only count ids still in this deck, so moved/deleted cards drop out
	const selectedCards =
		selectedDeck?.cards.filter((c) => selectedIds.has(c.cardId)) ?? [];
	const selectedCount = selectedCards.length;

	// Where every card lives, to find partners in other decks
	const cardDeckById = new Map();
	for (const deck of appData.decks || []) {
		for (const c of deck.cards) cardDeckById.set(c.cardId, deck.deckId);
	}

	// Partners of selected cards that aren't themselves selected
	const unselectedPartners = [];
	const seenPartners = new Set();
	for (const card of selectedCards) {
		const pid = card.partnerCardId;
		if (!pid || selectedIds.has(pid) || seenPartners.has(pid)) continue;
		const partnerDeckId = cardDeckById.get(pid);
		if (!partnerDeckId) continue;
		seenPartners.add(pid);
		unselectedPartners.push({ cardId: pid, deckId: partnerDeckId });
	}

	const visibleIds = sortedAndFilteredCards.map((c) => c.cardId);
	const allVisibleSelected =
		visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

	const exitSelectionMode = () => {
		setSelectionMode(false);
		setSelectedIds(new Set());
		setLastToggledId(null);
		setBulkDialog(null);
	};

	// Shift-click selects the range from the last toggled card
	const handleToggleSelect = (cardId, event) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			const shouldSelect = !prev.has(cardId);
			const from = visibleIds.indexOf(lastToggledId);
			const to = visibleIds.indexOf(cardId);
			if (event?.shiftKey && from !== -1 && to !== -1) {
				const [lo, hi] = from < to ? [from, to] : [to, from];
				for (const id of visibleIds.slice(lo, hi + 1)) {
					if (shouldSelect) next.add(id);
					else next.delete(id);
				}
			} else if (shouldSelect) {
				next.add(cardId);
			} else {
				next.delete(cardId);
			}
			return next;
		});
		setLastToggledId(cardId);
	};

	const toggleSelectAllVisible = () => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			for (const id of visibleIds) {
				if (allVisibleSelected) next.delete(id);
				else next.add(id);
			}
			return next;
		});
	};

	// Escape leaves selection mode (dialogs handle their own Escape)
	useEffect(() => {
		if (!selectionMode || bulkDialog) return;
		const handleKeyDown = (e) => {
			if (e.key === 'Escape') exitSelectionMode();
		};
		window.addEventListener('keydown', handleKeyDown);
		return () => window.removeEventListener('keydown', handleKeyDown);
	}, [selectionMode, bulkDialog]);

	// Leaving the deck clears any selection
	useEffect(() => {
		exitSelectionMode();
	}, [deckId]);

	const handleBulkMove = ({ target, partnerIds }) => {
		const ids = [...selectedCards.map((c) => c.cardId), ...partnerIds];
		const fullTarget = target.newDeck
			? {
					newDeck: {
						...target.newDeck,
						parentFolderId: selectedDeck.parentFolderId ?? null,
					},
				}
			: target;
		moveCards(ids, fullTarget);
		const targetName =
			target.newDeck?.deckName ??
			appData.decks.find((d) => d.deckId === target.deckId)?.deckName;
		showSuccess(
			`Moved ${ids.length} card${ids.length === 1 ? '' : 's'} to "${targetName}".`,
			'Cards Moved'
		);
		exitSelectionMode();
	};

	const handleBulkDelete = ({ partnerIds }) => {
		const ids = [...selectedCards.map((c) => c.cardId), ...partnerIds];
		deleteCards(ids);
		showSuccess(
			`Deleted ${ids.length} card${ids.length === 1 ? '' : 's'}.`,
			'Cards Deleted'
		);
		exitSelectionMode();
	};

	const toggleSortDirection = () => {
		setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
	};

	const handleSortChange = (newSortBy) => {
		if (sortBy === newSortBy) {
			toggleSortDirection();
		} else {
			setSortBy(newSortBy);
			setSortDirection('desc');
		}
	};

	const clearFilters = () => {
		setCardSearchTerm('');
		setSortBy('default');
		setSortDirection('desc');
		setFilterBy('all');
	};

	const hasActiveFilters =
		cardSearchTerm || sortBy !== 'default' || filterBy !== 'all';

	const handleDeleteCard = async (deckId, cardId) => {
		// Find the card to check for partner
		const card = selectedDeck?.cards.find((c) => c.cardId === cardId);
		const hasPartner = card?.partnerCardId;

		// Find the partner card if it exists (could be in any deck)
		let partnerCard = null;
		let partnerDeckId = null;
		if (hasPartner) {
			for (const deck of appData.decks || []) {
				const found = deck.cards.find(
					(c) => c.cardId === card.partnerCardId
				);
				if (found) {
					partnerCard = found;
					partnerDeckId = deck.deckId;
					break;
				}
			}
		}

		if (hasPartner && partnerCard) {
			// Ask if they want to delete the partner card too
			const deletePartner = await showConfirmation({
				title: 'Delete Card',
				message:
					'This card has a partner card (reversed front/back). Do you want to delete both cards?',
				confirmText: 'Delete Both',
				cancelText: 'Delete Only This Card',
				type: 'danger',
			});

			if (deletePartner === null) {
				// User cancelled (clicked outside or pressed escape)
				return;
			}

			deleteCard(deckId, cardId);
			if (deletePartner) {
				deleteCard(partnerDeckId, card.partnerCardId);
			}
		} else {
			// No partner, just confirm deletion normally
			const confirmed = await showConfirmation({
				title: 'Delete Card',
				message: 'Are you sure you want to delete this card?',
				confirmText: 'Delete',
				cancelText: 'Cancel',
				type: 'danger',
			});

			if (confirmed) {
				deleteCard(deckId, cardId);
			}
		}
	};

	const handleDuplicateCardsReversed = async () => {
		if (!selectedDeck || selectedDeck.cards.length === 0) {
			return;
		}

		const numWithoutPartnerCards =
			selectedDeck.cards.filter(canReverse).length;
		const numCloze = selectedDeck.cards.filter(
			(card) => card.template === 'cloze'
		).length;
		const numWithPartner =
			selectedDeck.cards.length - numWithoutPartnerCards - numCloze;

		let confirmMessage = `This will create ${numWithoutPartnerCards} new card(s) with reversed front/back values`;
		const skipped = [
			numWithPartner > 0 &&
				`${numWithPartner} card(s) already have a partner card`,
			numCloze > 0 && `${numCloze} cloze card(s) can't be reversed`,
		].filter(Boolean);
		if (skipped.length > 0) {
			confirmMessage += ` (${skipped.join('; ')})`;
		}
		confirmMessage += `. Continue?`;

		const confirmed = await showConfirmation({
			title: 'Duplicate Cards (Reversed)',
			message: confirmMessage,
			confirmText: 'Duplicate',
			cancelText: 'Cancel',
			type: 'info',
		});

		if (confirmed) {
			duplicateCardsReversed(deckId);
		}
	};

	const handleSchedulerChange = (schedulerId) => {
		const scheduler = SCHEDULERS[schedulerId];
		if (!scheduler) return;
		setDeckScheduler(deckId, schedulerId);
		showSuccess(
			`Cards here now come back when ${scheduler.label} says. Every card keeps its progress, and you can switch back any time.`,
			`${selectedDeck.deckName} uses ${scheduler.label}`
		);
	};

	const handleImportCards = async (event) => {
		const file = event.target.files?.[0];
		if (!file) {
			return;
		}

		event.target.value = '';

		try {
			const { basic, cloze, skipped } = parseCardImport(
				await file.text()
			);
			basic.forEach(({ front, back }) => addCard(deckId, front, back));
			cloze.forEach(({ text, extra }) =>
				addClozeNote(deckId, text, extra)
			);
			const clozeCards = cloze.reduce(
				(sum, note) => sum + clozeOrds(note.text).length,
				0
			);
			const total = basic.length + clozeCards;

			if (total > 0) {
				const parts = [`Imported ${total} card(s)`];
				if (cloze.length > 0) {
					parts.push(
						` (${clozeCards} from ${cloze.length} cloze note(s))`
					);
				}
				if (skipped > 0) {
					parts.push(`. ${skipped} row(s) were skipped.`);
				}
				showSuccess(parts.join(''), 'Import Complete');
			} else {
				showError(
					'No cards were imported. Each row needs a front and back separated by a tab, or cloze text with {{c1::...}} deletions.',
					'Import Failed'
				);
			}
		} catch (error) {
			showError(
				`Failed to import cards: ${error.message}`,
				'Import Failed'
			);
		}
	};

	const handleBack = () => {
		if (selectedDeck?.parentFolderId) {
			navigate(`/folder/${selectedDeck.parentFolderId}`);
		} else {
			navigate('/');
		}
	};

	// Missing parentFolderId means the deck is at the root
	const currentFolderId = selectedDeck?.parentFolderId ?? null;

	// Build folder tree for selection (excluding current deck's folder to prevent circular moves)
	const buildFolderOptions = () => {
		const options = [{ id: null, name: 'Root (No Folder)', level: 0 }];

		const addFolderRecursive = (folderId, level = 0) => {
			const folders = (appData.folders || []).filter(
				(f) => f.parentFolderId === folderId
			);

			folders.forEach((folder) => {
				options.push({
					id: folder.folderId,
					name: folder.folderName,
					level: level + 1,
					folder,
				});
				addFolderRecursive(folder.folderId, level + 1);
			});
		};

		// The deck's current folder stays listed but is marked Current and disabled
		addFolderRecursive(null, 0);

		return options;
	};

	const handleMoveDeck = async (targetFolderId) => {
		if (targetFolderId === currentFolderId) {
			showError('Deck is already in this folder.', 'Move Failed');
			setShowMoveDialog(false);
			return;
		}

		moveDeck(deckId, targetFolderId);
		setShowMoveDialog(false);
		showSuccess('Deck moved successfully.', 'Move Complete');

		// Navigate to the new location after a brief delay
		setTimeout(() => {
			if (targetFolderId) {
				navigate(`/folder/${targetFolderId}`);
			} else {
				navigate('/');
			}
		}, 500);
	};

	if (!selectedDeck) {
		return (
			<div className="py-12 text-center">
				<BookOpen className="mx-auto h-16 w-16 mb-4 text-gray-300 dark:text-slate-600" />
				<p className="text-lg text-gray-500 dark:text-gray-400 mb-2">
					Deck not found
				</p>
				<button
					onClick={() => navigate('/')}
					className="text-sm text-teal-600 dark:text-teal-400 hover:underline"
				>
					Return to home
				</button>
			</div>
		);
	}

	return (
		<div>
			<div className="mb-6 flex items-center justify-between">
				<button
					onClick={handleBack}
					className="flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-lg transition-colors duration-200"
				>
					<ArrowLeft className="h-5 w-5" />
					Back
				</button>
			</div>

			<Breadcrumbs deckId={deckId} deckName={selectedDeck.deckName} />

			<div className="bg-white dark:bg-slate-800 rounded-2xl shadow-lg border border-gray-100 dark:border-slate-700 p-6 hover:shadow-xl transition-shadow duration-300">
				<div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
					<div className="flex items-center gap-3">
						<div
							className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${getContainerColor(selectedDeck.deckColor).tile}`}
						>
							<ContainerIcon
								name={selectedDeck.deckSymbol}
								className="h-6 w-6"
							/>
						</div>
						<div>
							<h2 className="text-2xl font-bold text-gray-900 dark:text-slate-100">
								{selectedDeck.deckName}
							</h2>
							<p className="text-sm text-gray-600 dark:text-slate-400">
								{selectedDeck.cards.length} card(s)
							</p>
						</div>
					</div>
					<div className="flex items-center gap-2 flex-wrap">
						<input
							type="file"
							accept=".tsv,.txt"
							onChange={handleImportCards}
							className="hidden"
							id="import-cards-input"
						/>
						<label
							htmlFor="import-cards-input"
							className="flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300 cursor-pointer"
							title="Import cards from a TSV file: front and back, or cloze text and an optional extra, separated by a tab"
						>
							<FileUp className="h-5 w-5" />
							<span className="hidden lg:inline">
								Import Cards
							</span>
						</label>
						<button
							onClick={() => exportPack({ deckId })}
							disabled={exporting}
							className="flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:opacity-50"
							title="Export this deck as a pack, to share or to edit (e.g. with an AI agent) and import again"
						>
							<Download className="h-5 w-5" />
							<span className="hidden lg:inline">
								Export Pack
							</span>
						</button>
						<button
							onClick={() => exportAnki({ deckId })}
							disabled={exportingAnki}
							className="flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:opacity-50"
							title="Export this deck to Anki (.apkg), with its review history and due dates"
						>
							<FileOutput className="h-5 w-5" />
							<span className="hidden lg:inline">
								{exportingAnki
									? 'Exporting…'
									: 'Export to Anki'}
							</span>
						</button>
						<label
							className="flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus-within:ring-2 focus-within:ring-gray-300 cursor-pointer"
							title={`Scheduler: when this deck's cards come back. ${getScheduler(selectedDeck).description} Switching keeps every card's progress.`}
						>
							<CalendarClock className="h-5 w-5 shrink-0" />
							<span className="sr-only">Scheduler</span>
							<select
								value={getScheduler(selectedDeck).id}
								onChange={(e) =>
									handleSchedulerChange(e.target.value)
								}
								className="bg-transparent font-medium focus:outline-none cursor-pointer"
							>
								{Object.values(SCHEDULERS).map((scheduler) => (
									<option
										key={scheduler.id}
										value={scheduler.id}
										className="bg-white dark:bg-slate-700"
									>
										{scheduler.label}
									</option>
								))}
								<option
									disabled
									className="bg-white dark:bg-slate-700"
								>
									FSRS (coming)
								</option>
							</select>
						</label>
						<button
							onClick={() => setShowMoveDialog(true)}
							className="flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300"
							title="Move this deck to a different folder"
						>
							<FolderPlus className="h-5 w-5" />
							<span className="hidden lg:inline">
								Move to Folder
							</span>
						</button>
						{selectedDeck.cards.length > 0 && (
							<button
								onClick={() =>
									selectionMode
										? exitSelectionMode()
										: setSelectionMode(true)
								}
								className={`flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300 ${
									selectionMode
										? 'bg-teal-100 hover:bg-teal-200 text-teal-700 dark:bg-teal-900/40 dark:hover:bg-teal-900/60 dark:text-teal-300'
										: 'bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200'
								}`}
								title="Select multiple cards to move or delete"
								aria-pressed={selectionMode}
							>
								<CheckSquare className="h-5 w-5" />
								<span className="hidden lg:inline">Select</span>
							</button>
						)}
						{selectedDeck.cards.length > 0 && (
							<button
								onClick={handleDuplicateCardsReversed}
								className="flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300"
								title="Duplicate all cards with reversed front/back"
							>
								<Copy className="h-5 w-5" />
								<span className="hidden lg:inline">
									Duplicate Reversed
								</span>
							</button>
						)}
						{onStartReview && (
							<button
								onClick={() => onStartReview(deckId)}
								className="flex items-center gap-2 px-4 sm:px-6 py-2 sm:py-3 bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-medium rounded-xl shadow-lg hover:shadow-xl transform hover:-translate-y-0.5 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2"
							>
								<Play className="h-5 w-5" />
								<span className="hidden lg:inline">
									Study Now
								</span>
							</button>
						)}
					</div>
				</div>

				{/* Sort & Filter Toolbar */}
				{selectedDeck.cards.length > 0 && (
					<div className="mb-6 space-y-3">
						{/* Search and Clear */}
						<div className="flex items-center gap-3">
							<div className="relative flex-1">
								<Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-gray-400 dark:text-slate-500" />
								<input
									type="text"
									placeholder="Search cards..."
									value={cardSearchTerm}
									onChange={(e) =>
										setCardSearchTerm(e.target.value)
									}
									className="w-full pl-9 pr-4 py-2 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-lg text-gray-900 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all duration-200 text-sm"
								/>
							</div>
							{hasActiveFilters && (
								<button
									onClick={clearFilters}
									className="flex items-center gap-1.5 px-3 py-2 text-sm text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 rounded-lg transition-colors duration-200"
								>
									<X className="h-4 w-4" />
									Clear
								</button>
							)}
						</div>

						{/* Sort & Filter Controls */}
						<div className="flex flex-wrap items-center gap-2">
							{/* Filter Dropdown */}
							<div className="flex items-center gap-1.5">
								<Filter className="h-4 w-4 text-gray-500 dark:text-slate-500" />
								<select
									value={filterBy}
									onChange={(e) =>
										setFilterBy(e.target.value)
									}
									className="px-3 py-1.5 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-lg text-gray-700 dark:text-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent cursor-pointer"
								>
									<option value="all">All Cards</option>
									<option value="new">New</option>
									<option value="due">Due</option>
									<option value="learned">Learned</option>
									<option value="flagged">Flagged</option>
									<option value="starred">Starred</option>
								</select>
							</div>

							<div className="h-5 w-px bg-gray-200 dark:bg-slate-600 mx-1" />

							{/* Sort Options */}
							<div className="flex items-center gap-1.5">
								<ArrowUpDown className="h-4 w-4 text-gray-500 dark:text-slate-500" />
								<span className="text-sm text-gray-500 dark:text-slate-500">
									Sort:
								</span>
							</div>

							<button
								onClick={() => handleSortChange('reviews')}
								className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-sm font-medium transition-colors duration-200 ${
									sortBy === 'reviews'
										? 'bg-teal-100 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400'
										: 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-400 hover:bg-gray-200 dark:hover:bg-slate-600'
								}`}
							>
								<BookOpen className="h-3.5 w-3.5" />
								Reviews
								{sortBy === 'reviews' &&
									(sortDirection === 'asc' ? (
										<ArrowUp className="h-3.5 w-3.5" />
									) : (
										<ArrowDown className="h-3.5 w-3.5" />
									))}
							</button>

							<button
								onClick={() => handleSortChange('mastery')}
								className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-sm font-medium transition-colors duration-200 ${
									sortBy === 'mastery'
										? 'bg-teal-100 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400'
										: 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-400 hover:bg-gray-200 dark:hover:bg-slate-600'
								}`}
							>
								<Target className="h-3.5 w-3.5" />
								Mastery
								{sortBy === 'mastery' &&
									(sortDirection === 'asc' ? (
										<ArrowUp className="h-3.5 w-3.5" />
									) : (
										<ArrowDown className="h-3.5 w-3.5" />
									))}
							</button>

							<button
								onClick={() => handleSortChange('burden')}
								className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-sm font-medium transition-colors duration-200 ${
									sortBy === 'burden'
										? 'bg-teal-100 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400'
										: 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-400 hover:bg-gray-200 dark:hover:bg-slate-600'
								}`}
							>
								<BarChart3 className="h-3.5 w-3.5" />
								Burden
								{sortBy === 'burden' &&
									(sortDirection === 'asc' ? (
										<ArrowUp className="h-3.5 w-3.5" />
									) : (
										<ArrowDown className="h-3.5 w-3.5" />
									))}
							</button>
						</div>

						{/* Results count */}
						{hasActiveFilters && (
							<div className="text-sm text-gray-500 dark:text-slate-500">
								Showing {sortedAndFilteredCards.length} of{' '}
								{selectedDeck.cards.length} card(s)
							</div>
						)}
					</div>
				)}

				{/* Add Card */}
				<button
					onClick={() => setShowNewCardForm(true)}
					className="mb-6 flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-lg transition-colors duration-200"
				>
					<Plus className="h-5 w-5" />
					Add New Card
				</button>
				{showNewCardForm && (
					<NewCardModal
						type={newCardType}
						onTypeChange={setNewCardType}
						onAddBasic={(front, back) =>
							addCard(deckId, front, back)
						}
						onAddCloze={(text, extra) =>
							addClozeNote(deckId, text, extra)
						}
						onClose={() => setShowNewCardForm(false)}
					/>
				)}

				{/* Cards List */}
				<div className={`space-y-4 ${selectionMode ? 'pb-24' : ''}`}>
					{selectedDeck.cards.length === 0 ? (
						<div className="py-12 text-center">
							<FileText className="mx-auto h-16 w-16 mb-4 text-gray-300 dark:text-slate-600" />
							<p className="text-lg text-gray-500 dark:text-gray-400 mb-2">
								No cards yet
							</p>
							<p className="text-sm text-gray-400 dark:text-gray-500">
								Add your first card to get started!
							</p>
						</div>
					) : sortedAndFilteredCards.length === 0 ? (
						<div className="py-12 text-center">
							<Search className="mx-auto h-16 w-16 mb-4 text-gray-300 dark:text-slate-600" />
							<p className="text-lg text-gray-500 dark:text-gray-400 mb-2">
								No cards match your filters
							</p>
							<button
								onClick={clearFilters}
								className="text-sm text-teal-600 dark:text-teal-400 hover:underline"
							>
								Clear all filters
							</button>
						</div>
					) : (
						sortedAndFilteredCards.map((card) => (
							<CardListItem
								key={card.cardId}
								card={card}
								deckId={deckId}
								onEditCard={onEditCard}
								onDeleteCard={handleDeleteCard}
								onToggleCardStar={toggleCardStar}
								onToggleCardFlag={toggleCardFlag}
								selectable={selectionMode}
								selected={selectedIds.has(card.cardId)}
								onToggleSelect={handleToggleSelect}
								hasPartner={
									selectionMode &&
									cardDeckById.has(card.partnerCardId)
								}
							/>
						))
					)}
				</div>
			</div>

			{/* Multi-select action bar */}
			{selectionMode && (
				<div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 pointer-events-none">
					<div className="pointer-events-auto flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-2xl border border-gray-200 dark:border-slate-600 bg-white/95 dark:bg-slate-800/95 backdrop-blur px-4 py-3 shadow-2xl">
						<span className="text-sm font-semibold text-gray-900 dark:text-slate-100 tabular-nums">
							{selectedCount} selected
						</span>
						<button
							onClick={toggleSelectAllVisible}
							disabled={visibleIds.length === 0}
							className="px-2.5 py-1.5 text-sm text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-900/20 rounded-lg transition-colors disabled:opacity-50"
						>
							{allVisibleSelected
								? 'Deselect all'
								: hasActiveFilters
									? `Select ${visibleIds.length} shown`
									: 'Select all'}
						</button>
						<div className="ml-auto flex items-center gap-2">
							<button
								onClick={() => setBulkDialog('move')}
								disabled={selectedCount === 0}
								className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white rounded-lg shadow transition-all disabled:opacity-50 disabled:cursor-not-allowed"
							>
								<FolderInput className="h-4 w-4" />
								<span className="hidden sm:inline">
									Move to deck
								</span>
								<span className="sm:hidden">Move</span>
							</button>
							<button
								onClick={() => setBulkDialog('delete')}
								disabled={selectedCount === 0}
								className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
								title="Delete selected cards"
							>
								<Trash2 className="h-4 w-4" />
								<span className="hidden sm:inline">Delete</span>
							</button>
							<button
								onClick={exitSelectionMode}
								className="flex items-center gap-1 px-2.5 py-2 text-sm text-gray-600 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-700 rounded-lg transition-colors"
								title="Exit selection (Esc)"
							>
								<X className="h-4 w-4" />
								<span className="hidden sm:inline">Done</span>
							</button>
						</div>
					</div>
				</div>
			)}

			{bulkDialog === 'move' && (
				<MoveCardsDialog
					decks={appData.decks}
					folders={appData.folders}
					currentDeckId={deckId}
					selectedCount={selectedCount}
					unselectedPartners={unselectedPartners}
					onMove={handleBulkMove}
					onClose={() => setBulkDialog(null)}
				/>
			)}

			{bulkDialog === 'delete' && (
				<DeleteCardsDialog
					selectedCount={selectedCount}
					unselectedPartners={unselectedPartners}
					onDelete={handleBulkDelete}
					onClose={() => setBulkDialog(null)}
				/>
			)}

			{/* Move to Folder Dialog */}
			{showMoveDialog && (
				<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
					<div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl max-w-md w-full p-6">
						<div className="flex items-center justify-between mb-4">
							<h3 className="text-xl font-bold text-gray-900 dark:text-slate-100">
								Move Deck to Folder
							</h3>
							<button
								onClick={() => setShowMoveDialog(false)}
								className="text-gray-400 hover:text-gray-600 dark:hover:text-slate-300 transition-colors"
							>
								<X className="h-5 w-5" />
							</button>
						</div>

						<p className="text-sm text-gray-600 dark:text-slate-400 mb-4">
							Select a folder to move "{selectedDeck.deckName}"
							into:
						</p>

						<div className="max-h-64 overflow-y-auto mb-4 border border-gray-200 dark:border-slate-700 rounded-lg">
							{buildFolderOptions().map((option) => (
								<button
									key={option.id || 'root'}
									onClick={() => handleMoveDeck(option.id)}
									className={`w-full text-left px-4 py-3 hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors border-b border-gray-100 dark:border-slate-700 last:border-b-0 ${
										option.id === currentFolderId
											? 'bg-teal-50 dark:bg-teal-900/20'
											: ''
									}`}
									disabled={option.id === currentFolderId}
								>
									<div
										className="flex items-center gap-2"
										style={{
											paddingLeft: `${Math.max(0, option.level - 1)}rem`,
										}}
									>
										{option.folder ? (
											<ContainerIcon
												name={
													option.folder.folderSymbol
												}
												isFolder
												className={`h-4 w-4 shrink-0 ${getContainerColor(option.folder.folderColor).icon}`}
											/>
										) : (
											<Folder className="h-4 w-4 text-gray-500 dark:text-slate-400 shrink-0" />
										)}
										<span className="text-gray-900 dark:text-slate-100 font-medium">
											{option.name}
										</span>
										{option.id === currentFolderId && (
											<span className="ml-auto text-xs text-teal-600 dark:text-teal-400">
												Current
											</span>
										)}
									</div>
								</button>
							))}
							{buildFolderOptions().length === 1 && (
								<div className="px-4 py-3 text-sm text-gray-500 dark:text-slate-400 text-center">
									No other folders available
								</div>
							)}
						</div>

						<div className="flex gap-3">
							<button
								onClick={() => setShowMoveDialog(false)}
								className="flex-1 px-4 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-lg transition-colors duration-200"
							>
								Cancel
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
