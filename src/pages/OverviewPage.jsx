import { useAuth } from '../contexts/AuthContext';
import AuthView from '../components/AuthView';
import { useState, useRef, useMemo } from 'react';
import { Routes, Route } from 'react-router-dom';
import FolderBrowserView from '../components/FolderBrowserView';
import DeckCardsView from '../components/DeckCardsView';
import FolderCardsView from '../components/FolderCardsView';
import CardEditView from '../components/CardEditView';
import CardReviewView from '../components/Review/CardReviewView';
import ReviewSummary from '../components/Review/ReviewSummary';
import Header from '../components/Header';
import NotificationContainer from '../components/NotificationContainer';
import { normalizeContainerIcon } from '../config/containerIcons';
import Footer from '../components/Footer.jsx';
import DemoBanner from '../components/DemoBanner';
import { useAppData } from '../contexts/AppDataContext';
import { useDeckOperations } from '../hooks/useDeckOperations';
import { isReviewed, pickSchedule } from '../services/cardCalculations';
import { applyReview } from '../services/schedulers';
import { calculateStreakStats } from '../services/streak';
import { getFlipDuration } from '../services/reviewSettings';
import { shuffleSpreadingPartners } from '../services/reviewOrder';
import { EASE } from '../services/grades';

function OverviewPage() {
	const { user, isAuthenticated, isLoading: authLoading } = useAuth();
	const { appData, setAppData, isLoading, isSaving, isOnline } = useAppData();
	const [showAuthModal, setShowAuthModal] = useState(false);

	// Review session state
	const [selectedCardId, setSelectedCardId] = useState(null);
	const [editingDeckId, setEditingDeckId] = useState(null);
	const [currentDeckForReview, setCurrentDeckForReview] = useState(null);
	const [currentCardIndex, setCurrentCardIndex] = useState(0);
	const [isFlipped, setIsFlipped] = useState(false);
	const [reviewSections, setReviewSections] = useState([]);
	const [sessionReviews, setSessionReviews] = useState([]);
	// One entry per review this session, holding what's needed to take it back
	const [undoStack, setUndoStack] = useState([]);
	// Whether the summary was reached by working through the due and new cards
	// (celebrate) rather than by ending early
	const [isSessionComplete, setIsSessionComplete] = useState(false);
	const cardsCollectionBeforeReviewRef = useRef(null);

	// View state for edit/review overlays
	const [currentView, setCurrentView] = useState(null); // null, "edit", "review", "summary"
	const [previousView, setPreviousView] = useState(null); // Track view before opening edit

	const { updateCard, addCard, toggleCardFlag, toggleCardStar } =
		useDeckOperations();

	const startReview = (deckId) => {
		const deck = appData.decks?.find((d) => d.deckId === deckId);
		if (deck) {
			cardsCollectionBeforeReviewRef.current = JSON.parse(
				JSON.stringify(deck)
			);
			setSessionReviews([]);
			setUndoStack([]);
			setIsSessionComplete(false);

			const cards = deck.cards.slice();
			const now = Date.now();

			const dueCards = cards.filter(
				(card) => card.whenDue <= now && isReviewed(card)
			);
			const newCards = shuffleSpreadingPartners(
				cards.filter((card) => !isReviewed(card))
			);
			const notYetDueCards = cards.filter(
				(card) => card.whenDue > now && isReviewed(card)
			);

			dueCards.sort((a, b) => b.whenDue - a.whenDue);

			notYetDueCards.sort((a, b) => a.whenDue - b.whenDue);

			const orderedCards = [...dueCards, ...newCards, ...notYetDueCards];

			const sections = [
				{ type: 'due', label: 'Due', total: dueCards.length },
				{ type: 'new', label: 'New', total: newCards.length },
				{
					type: 'learned',
					label: 'Learned',
					total: notYetDueCards.length,
				},
			];

			setCurrentDeckForReview({ ...deck, cards: orderedCards });
			setReviewSections(sections);
			setCurrentCardIndex(0);
			setIsFlipped(false);
			setCurrentView('review');
		}
	};

	const startFolderReview = (folderId) => {
		// Helper function to recursively get all decks in a folder and its subfolders
		// Excludes archived decks
		const getAllDecksInFolder = (targetFolderId) => {
			// Root level folder - filter out archived decks
			if (!targetFolderId) {
				return (appData.decks || []).filter(
					(d) => !(d.isArchived || false)
				);
			}

			const allDecks = [];

			// Get direct decks in this folder (excluding archived)
			const directDecks = (appData.decks || []).filter(
				(d) =>
					d.parentFolderId === targetFolderId &&
					!(d.isArchived || false)
			);
			allDecks.push(...directDecks);

			// Get subfolders
			const subfolders = (appData.folders || []).filter(
				(f) => f.parentFolderId === targetFolderId
			);

			// Recursively get decks from subfolders
			subfolders.forEach((subfolder) => {
				const subfolderDecks = getAllDecksInFolder(subfolder.folderId);
				allDecks.push(...subfolderDecks);
			});

			return allDecks;
		};

		// Get all decks in the folder (recursively, excluding archived)
		const folderDecks = getAllDecksInFolder(folderId);

		if (folderDecks.length === 0) {
			return; // No decks in folder
		}

		// Collect all cards from all decks, tagging each with its source deckId
		const allCards = [];
		folderDecks.forEach((deck) => {
			deck.cards.forEach((card) => {
				allCards.push({
					...card,
					sourceDeckId: deck.deckId, // Track which deck this card belongs to
				});
			});
		});

		if (allCards.length === 0) {
			return; // No cards in any deck
		}

		// Create a snapshot of all decks before review for summary
		const decksBefore = folderDecks.map((deck) =>
			JSON.parse(JSON.stringify(deck))
		);
		cardsCollectionBeforeReviewRef.current = decksBefore;
		setSessionReviews([]);
		setUndoStack([]);
		setIsSessionComplete(false);

		const now = Date.now();

		const dueCards = allCards.filter(
			(card) => card.whenDue <= now && isReviewed(card)
		);
		const newCards = shuffleSpreadingPartners(
			allCards.filter((card) => !isReviewed(card))
		);
		const notYetDueCards = allCards.filter(
			(card) => card.whenDue > now && isReviewed(card)
		);

		dueCards.sort((a, b) => b.whenDue - a.whenDue);

		notYetDueCards.sort((a, b) => a.whenDue - b.whenDue);

		const orderedCards = [...dueCards, ...newCards, ...notYetDueCards];

		const sections = [
			{ type: 'due', label: 'Due', total: dueCards.length },
			{ type: 'new', label: 'New', total: newCards.length },
			{
				type: 'learned',
				label: 'Learned',
				total: notYetDueCards.length,
			},
		];

		// Create a virtual deck object for the folder review
		const folder = folderId
			? appData.folders?.find((f) => f.folderId === folderId)
			: null;
		const virtualDeck = {
			deckId: folderId || 'root-folder', // Use folderId or special ID for root
			deckName: folder ? `${folder.folderName} (All Decks)` : 'All Decks',
			deckSymbol: normalizeContainerIcon(folder?.folderSymbol, true),
			cards: orderedCards,
			isFolderReview: true, // Flag to indicate this is a folder review
		};

		setCurrentDeckForReview(virtualDeck);
		setReviewSections(sections);
		setCurrentCardIndex(0);
		setIsFlipped(false);
		setCurrentView('review');
	};

	const recordReview = (ease, timestamp = Date.now(), reviewDuration = 0) => {
		if (!currentDeckForReview) return;

		const card = currentDeckForReview.cards[currentCardIndex];
		if (!card) return;

		// Get the deckId for this card (use sourceDeckId for folder reviews)
		const deckId = card.sourceDeckId || currentDeckForReview.deckId;

		setSessionReviews((prev) => [
			...prev,
			{ cardId: card.cardId, ease, timestamp, reviewDuration },
		]);
		setUndoStack((prev) => [
			...prev,
			{
				cardIndex: currentCardIndex,
				deckId,
				cardId: card.cardId,
				schedule: pickSchedule(card),
			},
		]);

		const updatedCard = applyReview(card, ease, {
			deck: appData.decks?.find((d) => d.deckId === deckId),
			timestamp,
			reviewDuration,
		});

		// Only write the scheduling fields: the session copy of the card can be
		// stale (e.g. its partner was edited mid-session), and writing it back
		// whole would revert those edits
		setAppData((prev) => ({
			...prev,
			decks: (prev.decks || []).map((deck) =>
				deck.deckId === deckId
					? {
							...deck,
							cards: deck.cards.map((c) =>
								c.cardId === card.cardId
									? {
											...c,
											...pickSchedule(updatedCard),
										}
									: c
							),
						}
					: deck
			),
		}));

		const updatedCards = currentDeckForReview.cards.map((c) =>
			c.cardId === card.cardId ? updatedCard : c
		);
		setCurrentDeckForReview({
			...currentDeckForReview,
			cards: updatedCards,
		});

		setIsFlipped(false);

		// Delay showing the next card until the current one has flipped back enough
		// so the back side isn't visible. This prevents seeing the next card's back
		// during the flip-back animation.
		setTimeout(() => {
			const nextIndex = currentCardIndex + 1;
			setCurrentCardIndex(nextIndex);
			if (nextIndex >= currentDeckForReview.cards.length) {
				setIsSessionComplete(true);
				setCurrentView('summary');
				return;
			}
			// Due and new cards are done and only not-yet-due ones remain:
			// pause to celebrate and offer to study ahead instead of rolling on.
			if (nextIndex === dueAndNewCount && dueAndNewCount > 0) {
				setIsSessionComplete(true);
				setCurrentView('summary');
			}
		}, getFlipDuration());
	};

	const undoLastReview = () => {
		const last = undoStack[undoStack.length - 1];
		if (!last || !currentDeckForReview) return;

		// Only scheduling is rolled back; edits, stars and flags made since are kept
		const restore = (c) =>
			c.cardId === last.cardId ? { ...c, ...last.schedule } : c;

		setAppData((prev) => ({
			...prev,
			decks: (prev.decks || []).map((deck) =>
				deck.deckId === last.deckId
					? { ...deck, cards: deck.cards.map(restore) }
					: deck
			),
		}));
		setCurrentDeckForReview((prev) => ({
			...prev,
			cards: prev.cards.map(restore),
		}));
		setSessionReviews((prev) => prev.slice(0, -1));
		setUndoStack((prev) => prev.slice(0, -1));
		setIsSessionComplete(false);
		setCurrentCardIndex(last.cardIndex);
		// Come back answer-side up, ready to be graded again
		setIsFlipped(true);
		setCurrentView('review');
	};

	// Skip ahead: if the current card is in the Due or New section and more
	// sections follow, the rest of that section can be dropped from the session
	const skipTarget = (() => {
		let start = 0;
		for (let i = 0; i < reviewSections.length; i += 1) {
			const section = reviewSections[i];
			const end = start + section.total;
			if (currentCardIndex >= start && currentCardIndex < end) {
				if (section.type !== 'due' && section.type !== 'new') {
					return null;
				}
				const next = reviewSections
					.slice(i + 1)
					.find((s) => s.total > 0);
				if (!next) return null;
				return {
					type: section.type,
					start,
					end,
					remaining: end - currentCardIndex,
					nextType: next.type,
					nextLabel: next.label,
					nextCount: next.total,
				};
			}
			start = end;
		}
		return null;
	})();

	// Drop the cards not yet seen in the current section so the session moves
	// on to the next one. Skipped cards are untouched: new cards stay new and
	// due cards stay due. Learned cards get ordinary early reviews, which also
	// clear any catch-up reschedule.
	const skipSection = () => {
		if (!skipTarget) return;
		const { type, start, end } = skipTarget;

		const skip = () => {
			setCurrentDeckForReview((prev) => ({
				...prev,
				cards: [
					...prev.cards.slice(0, currentCardIndex),
					...prev.cards.slice(end),
				],
			}));
			setReviewSections((prev) =>
				prev.map((section) =>
					section.type === type
						? { ...section, total: currentCardIndex - start }
						: section
				)
			);
		};

		// Like recordReview, let the card flip back before swapping it so
		// the next card's answer isn't shown
		if (isFlipped) {
			setIsFlipped(false);
			setTimeout(skip, getFlipDuration());
		} else {
			skip();
		}
	};

	const handleEditCard = (deckId, cardId) => {
		// Save the current view so we can restore it after editing
		setPreviousView(currentView);
		setEditingDeckId(deckId);
		setSelectedCardId(cardId);
		setCurrentView('edit');
	};

	const handleSaveCard = (deckId, cardId, front, back) => {
		if (cardId) {
			// The review session picks this up through reviewDeck
			updateCard(deckId, cardId, front, back);
		} else {
			addCard(deckId, front, back);
		}
		// Restore the previous view (e.g., "review" if editing during review)
		setCurrentView(previousView);
		setPreviousView(null);
		setSelectedCardId(null);
		setEditingDeckId(null);
	};

	const handleCancelEdit = () => {
		// Restore the previous view (e.g., "review" if editing during review)
		setCurrentView(previousView);
		setPreviousView(null);
		setSelectedCardId(null);
		setEditingDeckId(null);
	};

	// The session keeps its own card list (order, scheduling), but content can
	// change mid-session: an edit, or a partner card updated alongside one.
	// Show the latest stored content so the session never displays stale text.
	const reviewDeck = useMemo(() => {
		if (!currentDeckForReview) return null;
		const stored = new Map();
		(appData.decks || []).forEach((deck) =>
			deck.cards.forEach((c) => stored.set(c.cardId, c))
		);
		return {
			...currentDeckForReview,
			cards: currentDeckForReview.cards.map((c) => {
				const s = stored.get(c.cardId);
				return s
					? {
							...c,
							front: s.front,
							back: s.back,
							clozeText: s.clozeText,
							clozeExtra: s.clozeExtra,
							isStarred: s.isStarred,
							isFlagged: s.isFlagged,
						}
					: c;
			}),
		};
	}, [currentDeckForReview, appData.decks]);

	const dueAndNewCount = reviewSections
		.filter((section) => section.type === 'due' || section.type === 'new')
		.reduce((sum, section) => sum + section.total, 0);

	const { streak } = useMemo(
		() => calculateStreakStats(appData.decks),
		[appData.decks]
	);

	const handleEndReview = () => {
		if (sessionReviews.length > 0) {
			setCurrentView('summary');
		} else {
			setCurrentView(null);
		}
	};

	// Cards whose most recent grade this session was Bad or Missed
	const missedCardIds = useMemo(() => {
		const latestEase = new Map();
		sessionReviews.forEach((r) => latestEase.set(r.cardId, r.ease));
		return [...latestEase]
			.filter(([, ease]) => ease === EASE.BAD || ease === EASE.MISSED)
			.map(([cardId]) => cardId);
	}, [sessionReviews]);

	// Another round over just the missed cards. Session stats keep accumulating,
	// but undo starts fresh since its card indexes belong to the previous round.
	const startMissedReview = () => {
		if (!currentDeckForReview || missedCardIds.length === 0) return;

		const missedCards = missedCardIds
			.map((cardId) =>
				currentDeckForReview.cards.find((c) => c.cardId === cardId)
			)
			.filter(Boolean);
		for (let i = missedCards.length - 1; i > 0; i -= 1) {
			const j = Math.floor(Math.random() * (i + 1));
			[missedCards[i], missedCards[j]] = [missedCards[j], missedCards[i]];
		}

		setCurrentDeckForReview({
			...currentDeckForReview,
			cards: missedCards,
		});
		setReviewSections([
			{ type: 'missed', label: 'Missed', total: missedCards.length },
		]);
		setUndoStack([]);
		setIsSessionComplete(false);
		setCurrentCardIndex(0);
		setIsFlipped(false);
		setCurrentView('review');
	};

	const handleCloseSummary = () => {
		setCurrentView(null);
		setCurrentDeckForReview(null);
		setCurrentCardIndex(0);
		setReviewSections([]);
		setIsFlipped(false);
		setSessionReviews([]);
		setUndoStack([]);
		setIsSessionComplete(false);
		cardsCollectionBeforeReviewRef.current = null;
	};

	// Show loading screen while checking auth or loading data
	if (authLoading || isLoading) {
		return (
			<div className="min-h-screen bg-gray-50 dark:bg-slate-900 flex items-center justify-center">
				<div className="text-center">
					<div className="animate-spin h-12 w-12 border-4 border-teal-500 border-t-transparent rounded-full mx-auto mb-4" />
					<p className="text-gray-600 dark:text-slate-400 text-lg">
						Loading your flashcards...
					</p>
					<p className="text-gray-500 dark:text-slate-500 text-sm mt-2">
						Syncing with cloud
					</p>
				</div>
			</div>
		);
	}

	const isStudying = currentView === 'review' && !!reviewDeck;

	return (
		<div
			className={`min-h-screen bg-gray-50 dark:bg-slate-900 flex flex-col ${
				// Studying fits one screen: the card scrolls inside itself
				// and the buttons stay in the same spot for every card
				isStudying ? 'h-dvh min-h-0' : ''
			}`}
		>
			<NotificationContainer />

			<div className={isStudying ? 'hidden' : ''}>
				<DemoBanner />
			</div>

			<Header
				user={user}
				isSaving={isSaving}
				isOnline={isOnline}
				onSignInClick={() => setShowAuthModal(true)}
			/>

			{/* Main content */}
			<main
				className={`flex-1 mx-auto max-w-7xl px-6 py-8 w-full ${
					isStudying
						? 'flex flex-col min-h-0 sm:py-6 compact:px-3 compact:pt-3 compact:pb-[max(0.75rem,env(safe-area-inset-bottom))]'
						: ''
				}`}
			>
				{currentView === null && (
					<Routes>
						<Route
							path="/"
							element={
								<FolderBrowserView
									onStartReview={startReview}
									onStartFolderReview={startFolderReview}
								/>
							}
						/>
						<Route
							path="/folder/:folderId"
							element={
								<FolderBrowserView
									onStartReview={startReview}
									onStartFolderReview={startFolderReview}
								/>
							}
						/>
						<Route
							path="/deck/:deckId"
							element={
								<DeckCardsView
									onEditCard={handleEditCard}
									onStartReview={startReview}
								/>
							}
						/>
						<Route
							path="/folder/:folderId/cards"
							element={
								<FolderCardsView onEditCard={handleEditCard} />
							}
						/>
					</Routes>
				)}

				{/* Edit overlay */}
				{currentView === 'edit' && editingDeckId && (
					<CardEditView
						appData={appData}
						deckId={editingDeckId}
						cardId={selectedCardId}
						onSave={handleSaveCard}
						onCancel={handleCancelEdit}
						onToggleStar={toggleCardStar}
						onToggleFlag={toggleCardFlag}
					/>
				)}

				{/* Review overlay */}
				{currentView === 'review' && reviewDeck && (
					<CardReviewView
						deck={reviewDeck}
						currentCardIndex={currentCardIndex}
						isFlipped={isFlipped}
						sections={reviewSections}
						onFlip={() => setIsFlipped(!isFlipped)}
						onReview={recordReview}
						onEditCard={(cardId) => {
							const card = currentDeckForReview.cards.find(
								(c) => c.cardId === cardId
							);
							const deckId =
								card?.sourceDeckId ||
								currentDeckForReview.deckId;
							handleEditCard(deckId, cardId);
						}}
						onEndReview={handleEndReview}
						onUndo={undoLastReview}
						canUndo={undoStack.length > 0}
						skipTarget={skipTarget}
						onSkipSection={skipSection}
						onToggleFlag={(cardId) => {
							const card = currentDeckForReview.cards.find(
								(c) => c.cardId === cardId
							);
							const deckId =
								card?.sourceDeckId ||
								currentDeckForReview.deckId;
							toggleCardFlag(deckId, cardId);
							const updatedCards = currentDeckForReview.cards.map(
								(c) =>
									c.cardId === cardId
										? {
												...c,
												isFlagged: !(
													c.isFlagged || false
												),
											}
										: c
							);
							setCurrentDeckForReview({
								...currentDeckForReview,
								cards: updatedCards,
							});
						}}
						onToggleStar={(cardId) => {
							const card = currentDeckForReview.cards.find(
								(c) => c.cardId === cardId
							);
							const deckId =
								card?.sourceDeckId ||
								currentDeckForReview.deckId;
							toggleCardStar(deckId, cardId);
							const updatedCards = currentDeckForReview.cards.map(
								(c) =>
									c.cardId === cardId
										? {
												...c,
												isStarred: !(
													c.isStarred || false
												),
											}
										: c
							);
							setCurrentDeckForReview({
								...currentDeckForReview,
								cards: updatedCards,
							});
						}}
					/>
				)}

				{/* Summary overlay */}
				{currentView === 'summary' && currentDeckForReview && (
					<ReviewSummary
						sessionReviews={sessionReviews}
						cardsCollectionBefore={
							currentDeckForReview.isFolderReview
								? {
										cards:
											cardsCollectionBeforeReviewRef.current?.flatMap(
												(deck) => deck.cards
											) || [],
									}
								: cardsCollectionBeforeReviewRef.current
						}
						cardsCollectionAfter={
							currentDeckForReview.isFolderReview
								? {
										cards: (appData.decks || [])
											.filter((d) =>
												cardsCollectionBeforeReviewRef.current?.some(
													(beforeDeck) =>
														beforeDeck.deckId ===
														d.deckId
												)
											)
											.flatMap((deck) => deck.cards),
									}
								: appData.decks?.find(
										(d) =>
											d.deckId ===
											currentDeckForReview.deckId
									)
						}
						onClose={handleCloseSummary}
						isComplete={isSessionComplete}
						studyAheadCount={
							isSessionComplete
								? currentDeckForReview.cards.length -
									currentCardIndex
								: 0
						}
						onStudyAhead={() => setCurrentView('review')}
						missedCount={missedCardIds.length}
						onReviewMissed={startMissedReview}
						onUndo={undoLastReview}
						canUndo={undoStack.length > 0}
						streak={streak}
					/>
				)}
			</main>

			<div className={isStudying ? 'hidden' : ''}>
				<Footer />
			</div>

			{/* Auth Modal - shown when user clicks Sign In or Sign Up */}
			{!isAuthenticated && showAuthModal && (
				<AuthView onClose={() => setShowAuthModal(false)} />
			)}
		</div>
	);
}

export default OverviewPage;
