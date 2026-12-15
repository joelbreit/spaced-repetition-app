import {
	RotateCcw,
	Edit,
	X,
	BarChart3,
	Clock,
	Target,
	Calendar,
	RulerDimensionLine,
	Weight,
	Settings,
	Volume2,
	Loader2,
	Pause,
	Undo2,
	Keyboard,
	FastForward,
	Gauge,
} from 'lucide-react';
import { useState, useEffect, useRef, useCallback } from 'react';
import SegmentedProgressBar from '../SegmentedProgressBar';
import CardSide from './CardSide';
import { clozeProps } from '../../services/cloze';
import { speakableText } from '../../services/markdown';
import ReviewSettingsModal from './ReviewSettingsModal';
import KeyboardShortcutsModal from './KeyboardShortcutsModal';
import AudioProgressBorder from './AudioProgressBorder';
import {
	getInterval,
	calculateLearningStrength,
	getPerDayReviewRate,
	formatIntervalShort,
	prettyPrintInterval,
} from '../../services/cardCalculations';
import {
	applyReview,
	gradeIntervals,
	gradesFor,
	getScheduler,
} from '../../services/schedulers';
import sm2 from '../../services/schedulers/sm2';
import { useAppData } from '../../contexts/AppDataContext';
import { useAuth } from '../../contexts/AuthContext';
import { readAloudAPI } from '../../services/apiStorage';
import { EASE, EASE_LABELS } from '../../services/grades';
import {
	FLIP_DURATIONS,
	loadReviewSettings,
	saveReviewSettings,
} from '../../services/reviewSettings';

// How each grade's button looks. Which grades are buttons depends on the
// deck's scheduler (gradesFor): Elastic has Bad to Good, SM-2 Anki's four,
// Missed to Easy
const GRADE_STYLES = {
	[EASE.BAD]: {
		button: 'bg-red-500 hover:bg-red-600 focus:ring-red-500',
		selected: 'ring-red-300 dark:ring-red-400',
	},
	[EASE.MISSED]: {
		button: 'bg-orange-500 hover:bg-orange-600 focus:ring-orange-500',
		selected: 'ring-orange-300 dark:ring-orange-400',
	},
	[EASE.EFFORTFUL]: {
		button: 'bg-green-500 hover:bg-green-600 focus:ring-green-500',
		selected: 'ring-green-300 dark:ring-green-400',
	},
	[EASE.GOOD]: {
		button: 'bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 focus:ring-teal-500',
		selected: 'ring-teal-300 dark:ring-teal-400',
	},
	[EASE.EASY]: {
		button: 'bg-sky-500 hover:bg-sky-600 focus:ring-sky-500',
		selected: 'ring-sky-300 dark:ring-sky-400',
	},
};

// Arrow keys (existing muscle memory) plus 1-4 for the buttons left to
// right (the Anki convention). The keys are button positions, not the
// stored ease numbers.
const POSITION_HINTS = ['←', '↓', '→', '↑'];
const POSITION_KEYS = {
	ArrowLeft: 0,
	1: 0,
	ArrowDown: 1,
	2: 1,
	ArrowRight: 2,
	3: 2,
	ArrowUp: 3,
	4: 3,
};

// Color + height double-encode each grade so similar hues (red/orange,
// green/teal) stay distinguishable; the row reads like a tiny sparkline
// Each grade is one even step (3px) taller than the one below it
const GRADE_MARKS = {
	[EASE.BAD]: 'h-0.75 bg-red-500',
	[EASE.MISSED]: 'h-1.5 bg-orange-500',
	[EASE.EFFORTFUL]: 'h-2.25 bg-green-500',
	[EASE.GOOD]: 'h-3 bg-teal-500',
	[EASE.EASY]: 'h-3.75 bg-sky-500',
};

const RECENT_GRADE_COUNT = 5;

// Show Answer sits where the grade buttons appear, so ignore
// grade taps this soon after the answer shows (a double tap)
const GRADE_TAP_GUARD_MS = 400;

// Skip link picks up the color of the section it moves on to
const SKIP_HOVER_COLORS = {
	new: 'hover:text-teal-600 dark:hover:text-teal-400 focus-visible:text-teal-600 dark:focus-visible:text-teal-400',
	learned:
		'hover:text-green-600 dark:hover:text-green-400 focus-visible:text-green-600 dark:focus-visible:text-green-400',
};

export default function CardReviewView({
	deck,
	currentCardIndex,
	isFlipped,
	sections = [],
	onFlip,
	onReview,
	onEditCard,
	onEndReview,
	onToggleFlag,
	onToggleStar,
	onUndo,
	canUndo = false,
	skipTarget = null,
	onSkipSection,
}) {
	const { appData } = useAppData();
	// Read aloud calls Polly through an authenticated endpoint, so guests
	// don't get it
	const { isAuthenticated, authToken, refreshToken } = useAuth();
	const canReadAloud = isAuthenticated && !!authToken;
	const currentCard = deck.cards[currentCardIndex];
	const totalCards = deck.cards.length;
	const isFlagged = currentCard?.isFlagged || false;
	const isStarred = currentCard?.isStarred || false;

	// Get source deck info if this is a folder review
	const sourceDeck = currentCard?.sourceDeckId
		? appData.decks?.find((d) => d.deckId === currentCard.sourceDeckId)
		: null;
	// The deck the card is in, whose scheduler grades it
	const cardDeck =
		sourceDeck ??
		appData.decks?.find((d) => d.deckId === deck.deckId) ??
		deck;
	// The buttons: the deck's scheduler's grades, left to right
	const gradeEases = gradesFor(cardDeck);
	const grades = gradeEases.map((ease, i) => ({
		ease,
		label: EASE_LABELS[ease],
		hint: POSITION_HINTS[i],
		...GRADE_STYLES[ease],
	}));
	const displayDeckName = sourceDeck?.deckName || deck.deckName;
	const displayDeckSymbol = sourceDeck?.deckSymbol || deck.deckSymbol;
	const displayDeckColor = sourceDeck?.deckColor || deck.deckColor;

	// Animation state for review result
	const [animationResult, setAnimationResult] = useState(null);
	const [selectedReview, setSelectedReview] = useState(null);

	// Track if the current card has been flipped at least once
	const [hasBeenFlipped, setHasBeenFlipped] = useState(false);
	// Index and id together: skipping new cards swaps the card at an index
	const cardPosition = `${currentCardIndex}:${currentCard?.cardId}`;
	const previousCardPositionRef = useRef(cardPosition);

	// Track review timing - start time when card is first viewed
	const reviewStartTimeRef = useRef(null);
	const revealedAtRef = useRef(0);

	// Read aloud state
	const [isLoadingAudio, setIsLoadingAudio] = useState(false);
	const [isPlayingAudio, setIsPlayingAudio] = useState(false);
	const audioPlayerRef = useRef(null);
	const currentAudioTextRef = useRef(null);
	const audioCacheRef = useRef(new Map());
	const prefetchInFlightRef = useRef(new Set());
	const cacheVersionRef = useRef(0);

	// Review settings: text-to-speech and card animation
	const [readAloudSettings, setReadAloudSettings] =
		useState(loadReviewSettings);
	const flipDuration = FLIP_DURATIONS[readAloudSettings.flipSpeed] ?? 200;

	// A graded review waiting on audio to finish before advancing
	const pendingReviewRef = useRef(null);
	// The card as it will be once that review is recorded, so the stats
	// footer shows the new values during the animation and audio wait
	const [gradedCard, setGradedCard] = useState(null);
	const [awaitingAudio, setAwaitingAudio] = useState(false);

	// Convenience accessor for playback speed
	const playbackSpeed = readAloudSettings.playbackSpeed;

	// Settings modal state
	const [showSettingsModal, setShowSettingsModal] = useState(false);
	const [showShortcuts, setShowShortcuts] = useState(false);

	// Initialize timer on mount and reset hasBeenFlipped and start timer when card changes
	useEffect(() => {
		if (previousCardPositionRef.current !== cardPosition) {
			setHasBeenFlipped(false);
			setSelectedReview(null);
			previousCardPositionRef.current = cardPosition;
			reviewStartTimeRef.current = Date.now();
		}
	}, [cardPosition]);

	// Initialize timer on initial mount
	useEffect(() => {
		if (reviewStartTimeRef.current === null && currentCard) {
			reviewStartTimeRef.current = Date.now();
		}
	}, [currentCard]);

	// Mark as flipped when isFlipped becomes true
	useEffect(() => {
		if (isFlipped && !hasBeenFlipped) {
			setHasBeenFlipped(true);
			revealedAtRef.current = Date.now();
		}
	}, [isFlipped, hasBeenFlipped]);

	// Get or create audio player
	const getAudioPlayer = useCallback(() => {
		let audioPlayer = document.getElementById('flashcard-audio-player');
		if (!audioPlayer) {
			audioPlayer = document.createElement('audio');
			audioPlayer.id = 'flashcard-audio-player';
			audioPlayer.style.display = 'none';
			document.body.appendChild(audioPlayer);
		}
		return audioPlayer;
	}, []);

	// Set up audio event listeners
	useEffect(() => {
		const audioPlayer = getAudioPlayer();
		audioPlayerRef.current = audioPlayer;

		const handlePlay = () => setIsPlayingAudio(true);
		const handlePause = () => setIsPlayingAudio(false);
		const handleEnded = () => {
			setIsPlayingAudio(false);
			currentAudioTextRef.current = null;
		};
		const handleError = () => {
			setIsLoadingAudio(false);
			setIsPlayingAudio(false);
			currentAudioTextRef.current = null;
		};

		audioPlayer.addEventListener('play', handlePlay);
		audioPlayer.addEventListener('pause', handlePause);
		audioPlayer.addEventListener('ended', handleEnded);
		audioPlayer.addEventListener('error', handleError);

		return () => {
			audioPlayer.removeEventListener('play', handlePlay);
			audioPlayer.removeEventListener('pause', handlePause);
			audioPlayer.removeEventListener('ended', handleEnded);
			audioPlayer.removeEventListener('error', handleError);
		};
	}, [getAudioPlayer]);

	// Update playback speed when it changes
	useEffect(() => {
		if (audioPlayerRef.current) {
			audioPlayerRef.current.playbackRate = playbackSpeed;
		}
	}, [playbackSpeed]);

	// Clear cache when voice or engine changes
	useEffect(() => {
		audioCacheRef.current.clear();
		prefetchInFlightRef.current.clear();
		cacheVersionRef.current += 1;
	}, [readAloudSettings.voiceId, readAloudSettings.engine]);

	// Prefetch audio for upcoming cards
	useEffect(() => {
		if (!readAloudSettings.prefetchAudio || !canReadAloud) return;
		const { voiceId, engine } = readAloudSettings;
		const cards = deck.cards;
		const end = Math.min(currentCardIndex + 3, cards.length);
		const version = cacheVersionRef.current;

		for (let i = currentCardIndex; i < end; i++) {
			const card = cards[i];
			for (const text of [card.front, card.back].map(speakableText)) {
				if (!text?.trim()) continue;
				const key = `${voiceId}|${engine}|${text}`;
				if (
					audioCacheRef.current.has(key) ||
					prefetchInFlightRef.current.has(key)
				)
					continue;

				prefetchInFlightRef.current.add(key);
				readAloudAPI(text, voiceId, engine, { authToken, refreshToken })
					.then((blob) => {
						if (cacheVersionRef.current === version) {
							audioCacheRef.current.set(key, blob);
						}
					})
					.catch(() => {
						/* silent fail — prefetch is best-effort */
					})
					.finally(() => {
						prefetchInFlightRef.current.delete(key);
					});
			}
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [
		currentCardIndex,
		readAloudSettings.prefetchAudio,
		canReadAloud,
		readAloudSettings.voiceId,
		readAloudSettings.engine,
		deck.cards,
	]);

	// Stop audio when card changes or flips
	useEffect(() => {
		const audioPlayer = audioPlayerRef.current;
		if (audioPlayer && !audioPlayer.paused) {
			audioPlayer.pause();
		}
		setIsPlayingAudio(false);
		setIsLoadingAudio(false);
		currentAudioTextRef.current = null;
	}, [currentCardIndex, isFlipped]);

	// Auto-read when side is shown (after flip animation)
	useEffect(() => {
		const autoRead = readAloudSettings.autoRead;
		if (
			autoRead === 'off' ||
			!canReadAloud ||
			!currentCard ||
			animationResult
		) {
			return;
		}
		const timeoutId = setTimeout(() => {
			const frontLen = (currentCard.front || '').length;
			const backLen = (currentCard.back || '').length;
			let shouldRead = false;

			if (autoRead === 'both') {
				shouldRead = true;
			} else if (autoRead === 'front') {
				shouldRead = !isFlipped;
			} else if (autoRead === 'back') {
				shouldRead = isFlipped;
			} else if (autoRead === 'longer') {
				if (!isFlipped && frontLen >= backLen) shouldRead = true;
				if (isFlipped && backLen >= frontLen) shouldRead = true;
			}

			if (shouldRead) {
				const textToRead = isFlipped
					? currentCard.back
					: currentCard.front;
				if ((textToRead || '').trim()) {
					handleReadAloud();
				}
			}
		}, flipDuration + 50);
		return () => clearTimeout(timeoutId);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [
		isFlipped,
		currentCardIndex,
		currentCard?.cardId,
		readAloudSettings.autoRead,
		canReadAloud,
		animationResult,
		currentCard,
		flipDuration,
	]);

	// Handle settings save
	const handleSaveSettings = (newSettings) => {
		setReadAloudSettings(newSettings);
		saveReviewSettings(newSettings);
	};

	// Handle Read Aloud
	const handleReadAloud = useCallback(async () => {
		const textToRead = speakableText(
			isFlipped ? currentCard?.back : currentCard?.front
		);
		if (!textToRead?.trim() || !canReadAloud) return;

		const audioPlayer = audioPlayerRef.current;

		// If already playing the same text, pause it
		if (isPlayingAudio && currentAudioTextRef.current === textToRead) {
			audioPlayer?.pause();
			return;
		}

		// If paused and it's the same text, resume
		if (
			audioPlayer &&
			audioPlayer.paused &&
			audioPlayer.src &&
			currentAudioTextRef.current === textToRead
		) {
			audioPlayer.play();
			return;
		}

		// Otherwise, load and play new audio
		setIsLoadingAudio(true);

		try {
			const cacheKey = `${readAloudSettings.voiceId}|${readAloudSettings.engine}|${textToRead}`;
			let audioBlob = audioCacheRef.current.get(cacheKey);

			if (!audioBlob) {
				audioBlob = await readAloudAPI(
					textToRead,
					readAloudSettings.voiceId,
					readAloudSettings.engine,
					{ authToken, refreshToken }
				);
				audioCacheRef.current.set(cacheKey, audioBlob);
			}

			const player = getAudioPlayer();

			if (player.src) {
				URL.revokeObjectURL(player.src);
			}

			currentAudioTextRef.current = textToRead;

			player.onloadedmetadata = () => {
				player.playbackRate = playbackSpeed;
				setIsLoadingAudio(false);
			};

			player.src = URL.createObjectURL(audioBlob);
			player.play().catch((error) => {
				console.error('Failed to play audio:', error);
				setIsLoadingAudio(false);
				setIsPlayingAudio(false);
				currentAudioTextRef.current = null;
			});
		} catch (error) {
			console.error('Failed to read aloud:', error);
			setIsLoadingAudio(false);
			setIsPlayingAudio(false);
			currentAudioTextRef.current = null;
		}
	}, [
		isFlipped,
		currentCard,
		isPlayingAudio,
		readAloudSettings,
		playbackSpeed,
		getAudioPlayer,
		canReadAloud,
		authToken,
		refreshToken,
	]);

	// Record the graded review and move on to the next card
	const commitPendingReview = useCallback(() => {
		const pending = pendingReviewRef.current;
		if (!pending) return;
		pendingReviewRef.current = null;
		setAwaitingAudio(false);
		setGradedCard(null);

		onReview(pending.ease, pending.timestamp, pending.reviewDuration);

		setTimeout(() => {
			setAnimationResult(null);
			setSelectedReview(null);
		}, 300);
	}, [onReview]);

	// Handle review button click - trigger animation then record
	const handleReview = useCallback(
		(ease) => {
			if (!currentCard) return;

			const timestamp = Date.now();

			const reviewDuration = reviewStartTimeRef.current
				? timestamp - reviewStartTimeRef.current
				: 0;

			setAnimationResult(ease);
			setSelectedReview(ease);
			pendingReviewRef.current = { ease, timestamp, reviewDuration };
			setGradedCard(
				applyReview(currentCard, ease, {
					deck: cardDeck,
					timestamp,
					reviewDuration,
				})
			);

			setTimeout(() => {
				if (readAloudSettings.waitForAudio) {
					// The effect below records it once audio is done
					setAwaitingAudio(true);
				} else {
					commitPendingReview();
				}
			}, 600);
		},
		[
			currentCard,
			cardDeck,
			readAloudSettings.waitForAudio,
			commitPendingReview,
		]
	);

	// While waiting on audio, advance once it ends, is paused or fails
	useEffect(() => {
		if (!awaitingAudio) return;
		const player = audioPlayerRef.current;
		const playing = player && !player.paused && !player.ended;
		if (!isLoadingAudio && !playing) {
			commitPendingReview();
		}
	}, [awaitingAudio, isPlayingAudio, isLoadingAudio, commitPendingReview]);

	// Keyboard shortcuts
	useEffect(() => {
		const handleKeyDown = (event) => {
			const { tagName, isContentEditable } = event.target;
			if (
				tagName === 'INPUT' ||
				tagName === 'TEXTAREA' ||
				tagName === 'SELECT' ||
				isContentEditable
			) {
				return;
			}

			// While a modal is open, the only key handled here is Escape to close it
			if (showSettingsModal || showShortcuts) {
				if (event.key === 'Escape') {
					event.preventDefault();
					setShowSettingsModal(false);
					setShowShortcuts(false);
				}
				return;
			}

			if (event.key === 'Escape') {
				event.preventDefault();
				onEndReview();
				return;
			}

			// Space or Enter skips the rest of the audio and moves on
			if (
				awaitingAudio &&
				(event.key === ' ' ||
					event.code === 'Space' ||
					event.key === 'Enter')
			) {
				event.preventDefault();
				commitPendingReview();
				return;
			}

			// Undo: Z, or Ctrl/Cmd+Z
			if ((event.key === 'z' || event.key === 'Z') && !event.altKey) {
				event.preventDefault();
				if (canUndo && !animationResult) {
					onUndo?.();
				}
				return;
			}

			// Leave other browser/OS shortcuts alone
			if (event.ctrlKey || event.metaKey || event.altKey) {
				return;
			}

			if (event.key === '?') {
				event.preventDefault();
				setShowShortcuts(true);
				return;
			}

			// Space: play/pause audio
			if (event.key === ' ' || event.code === 'Space') {
				event.preventDefault();
				if (!animationResult) {
					handleReadAloud();
				}
				return;
			}

			// Enter: flip card
			if (event.key === 'Enter') {
				event.preventDefault();
				if (!animationResult) {
					onFlip();
				}
				return;
			}

			if (!currentCard || animationResult) {
				return;
			}

			switch (event.key.toLowerCase()) {
				case 'e':
					event.preventDefault();
					onEditCard(currentCard.cardId);
					return;
				case 's':
					event.preventDefault();
					onToggleStar(currentCard.cardId);
					return;
				case 'f':
					event.preventDefault();
					onToggleFlag(currentCard.cardId);
					return;
			}

			// Grades only count once the answer has been seen
			const ease = gradeEases[POSITION_KEYS[event.key]];
			if (ease !== undefined && hasBeenFlipped) {
				event.preventDefault();
				handleReview(ease);
			}
		};

		window.addEventListener('keydown', handleKeyDown);
		return () => {
			window.removeEventListener('keydown', handleKeyDown);
		};
	}, [
		currentCard,
		gradeEases,
		hasBeenFlipped,
		animationResult,
		handleReadAloud,
		handleReview,
		onFlip,
		onEditCard,
		onToggleStar,
		onToggleFlag,
		onUndo,
		canUndo,
		showSettingsModal,
		showShortcuts,
		onEndReview,
		awaitingAudio,
		commitPendingReview,
	]);

	if (!currentCard) {
		return null;
	}

	// Get animation color based on result
	const getAnimationColor = () => {
		if (!animationResult) return null;

		const colors = {
			[EASE.BAD]: 'bg-red-500/20 dark:bg-red-500/30 border-red-500/50',
			[EASE.MISSED]:
				'bg-orange-500/20 dark:bg-orange-500/30 border-orange-500/50',
			[EASE.EFFORTFUL]:
				'bg-green-500/20 dark:bg-green-500/30 border-green-500/50',
			[EASE.GOOD]:
				'bg-teal-500/20 dark:bg-teal-500/30 border-teal-500/50',
		};
		return colors[animationResult] || null;
	};

	// Calculate statistics, from the just-graded card while it's pending
	const statsCard = gradedCard ?? currentCard;
	const reviews = statsCard.reviews || [];
	const reviewCount = reviews.length;

	const lastReview = reviews.length > 0 ? reviews[reviews.length - 1] : null;
	const timeSinceLastReview = lastReview
		? Date.now() - lastReview.timestamp
		: null;

	const formatTimeAgo = (ms) => {
		if (!ms) return 'Never';
		const seconds = Math.floor(ms / 1000);
		const minutes = Math.floor(seconds / 60);
		const hours = Math.floor(minutes / 60);
		const days = Math.floor(hours / 24);

		if (days > 0) return `${days}d ago`;
		if (hours > 0) return `${hours}h ago`;
		if (minutes > 0) return `${minutes}m ago`;
		return 'Just now';
	};

	const learningStrength = calculateLearningStrength(statsCard);

	// Calendar days, not 24h blocks: due later today is "Today", not
	// "Tomorrow". Rounding absorbs the 23/25h days around DST changes.
	const startOfDay = (time) => new Date(time).setHours(0, 0, 0, 0);
	const daysUntilDue = statsCard.whenDue
		? Math.round(
				(startOfDay(statsCard.whenDue) - startOfDay(Date.now())) /
					(1000 * 60 * 60 * 24)
			)
		: 0;

	const formatDaysUntilDue = () => {
		if (!statsCard.whenDue) return 'Due';
		if (daysUntilDue < 0) {
			const daysAgo = Math.abs(daysUntilDue);
			if (daysAgo === 1) return 'Yesterday';
			return `${daysAgo}d overdue`;
		}
		if (daysUntilDue === 0) return 'Today';
		if (daysUntilDue === 1) return 'Tomorrow';
		return `In ${daysUntilDue}d`;
	};

	const formatInterval = () => {
		const interval = getInterval(statsCard);
		const days = Math.floor(interval / (1000 * 60 * 60 * 24));
		if (days > 0) return `${days}d`;
		const hours = Math.floor(interval / (1000 * 60 * 60));
		if (hours > 0) return `${hours}h`;
		const minutes = Math.floor(interval / (1000 * 60));
		if (minutes > 0) return `${minutes}m`;
		return `${Math.floor(interval / 1000)}s`;
	};

	const getDueColor = () => {
		if (daysUntilDue < 0) return 'text-red-600 dark:text-red-400';
		if (daysUntilDue === 0) return 'text-orange-600 dark:text-orange-400';
		return 'text-gray-600 dark:text-gray-400';
	};

	// What each grade would schedule, shown on the buttons before choosing
	const previewIntervals = gradeIntervals(currentCard, cardDeck, gradeEases);

	// Last few grades as bars, oldest to newest
	const recentReviews = reviews.slice(-RECENT_GRADE_COUNT);
	const recentGrades = recentReviews.length > 0 && (
		<span
			className="flex h-3.75 items-end gap-0.5"
			title={`Last ${recentReviews.length === 1 ? 'grade' : `${recentReviews.length} grades`}: ${recentReviews
				.map((r) => EASE_LABELS[r.ease] ?? r.ease)
				.join(', ')}`}
		>
			{recentReviews.map((r, i) => (
				<span
					key={r.reviewId || i}
					className={`w-1 rounded-full ${GRADE_MARKS[r.ease] || 'h-0.75 bg-gray-400'}`}
				/>
			))}
		</span>
	);

	// SM-2's ease (Anki's factor), on cards whose deck schedules with it
	const easeFactor =
		getScheduler(cardDeck).id === sm2.id ? statsCard.sm2?.factor : null;

	// Build stats array for CardSide
	const cardStats = [
		{
			icon: <BarChart3 className="h-3 w-3 text-teal-500" />,
			value: reviewCount,
			label: 'reviews',
		},
		...(recentGrades ? [{ value: recentGrades }] : []),
		{
			icon: <Clock className="h-3 w-3 text-blue-500" />,
			value: formatTimeAgo(timeSinceLastReview),
		},
		{
			icon: <Target className="h-3 w-3 text-green-500" />,
			value: `${Math.round(learningStrength)}%`,
			label: 'mastery',
		},
		{
			icon: <Calendar className="h-3 w-3 text-cyan-500" />,
			value: formatDaysUntilDue(),
			valueColor: getDueColor(),
		},
		{
			icon: <RulerDimensionLine className="h-3 w-3 text-blue-500" />,
			value: formatInterval(),
			label: 'interval',
		},
		...(easeFactor
			? [
					{
						icon: <Gauge className="h-3 w-3 text-amber-500" />,
						value: `${Math.round(easeFactor * 100)}%`,
						label: 'ease',
					},
				]
			: []),
		{
			icon: <Weight className="h-3 w-3 text-purple-500" />,
			value: getPerDayReviewRate(statsCard).toFixed(2),
			label: 'burden',
		},
	];

	return (
		<div className="mx-auto w-full max-w-4xl compact:max-w-none flex-1 min-h-0 flex flex-col">
			{/* Segmented Progress Bar */}
			<SegmentedProgressBar
				className="mb-4 compact:mb-3 shrink-0"
				sections={sections}
				currentCardIndex={currentCardIndex}
				totalCards={totalCards}
				footerAction={
					skipTarget &&
					onSkipSection && (
						<button
							type="button"
							onClick={onSkipSection}
							disabled={!!animationResult}
							title={`Skip the remaining ${skipTarget.remaining} ${skipTarget.type} card${skipTarget.remaining !== 1 ? 's' : ''} (they stay ${skipTarget.type}) and move on to ${skipTarget.nextCount} ${skipTarget.nextLabel.toLowerCase()} card${skipTarget.nextCount !== 1 ? 's' : ''}`}
							className={`inline-flex items-center gap-1 font-medium rounded transition-colors duration-200 focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
								SKIP_HOVER_COLORS[skipTarget.nextType] ||
								SKIP_HOVER_COLORS.learned
							}`}
						>
							Skip to {skipTarget.nextLabel.toLowerCase()}
							<FastForward
								className="h-3 w-3"
								aria-hidden="true"
							/>
						</button>
					)
				}
			/>

			{/* The card takes the space the buttons leave (up to a cap on big
			    screens), and the buttons keep one size, so they stay in the
			    same spot whatever the card holds; on a phone turned sideways,
			    the buttons go on the right */}
			<div className="flex-1 min-h-0 flex flex-col gap-3 sm:gap-4 short:flex-row short:gap-3">
				<div className="flex-1 min-h-0 flex flex-col sm:max-h-[36rem] compact:max-h-none">
					{/* Card */}
					<div
						className="flex-1 min-h-0"
						style={{ perspective: '1000px' }}
					>
						<div
							className={`cursor-pointer group animate-scale-in h-full grid-rows-[minmax(0,1fr)] ${
								animationResult ? 'pointer-events-none' : ''
							}`}
							onClick={animationResult ? undefined : onFlip}
							style={{
								transformStyle: 'preserve-3d',
								transform: isFlipped
									? 'rotateY(180deg)'
									: 'rotateY(0deg)',
								transition: flipDuration
									? `transform ${flipDuration}ms cubic-bezier(0.4, 0.0, 0.2, 1)`
									: 'none',
								display: 'grid',
							}}
						>
							{/* Front Side */}
							<CardSide
								side="Front"
								text={currentCard.front}
								cloze={clozeProps(currentCard, 'front')}
								animationResult={animationResult}
								animationColor={getAnimationColor()}
								isStarred={isStarred}
								isFlagged={isFlagged}
								onToggleStar={onToggleStar}
								onToggleFlag={onToggleFlag}
								cardId={currentCard.cardId}
								transform="rotateY(0deg)"
								deckName={displayDeckName}
								deckSymbol={displayDeckSymbol}
								deckColor={displayDeckColor}
								stats={cardStats}
							/>

							{/* Back Side */}
							<CardSide
								side="Back"
								text={currentCard.back}
								cloze={clozeProps(currentCard, 'back')}
								animationResult={animationResult}
								animationColor={getAnimationColor()}
								isStarred={isStarred}
								isFlagged={isFlagged}
								onToggleStar={onToggleStar}
								onToggleFlag={onToggleFlag}
								cardId={currentCard.cardId}
								transform="rotateY(180deg)"
								deckName={displayDeckName}
								deckSymbol={displayDeckSymbol}
								deckColor={displayDeckColor}
								stats={cardStats}
							/>
						</div>
					</div>

					{awaitingAudio && (
						<div className="mt-2 flex justify-center">
							<button
								onClick={commitPendingReview}
								className="inline-flex items-center gap-2 px-3 py-1.5 text-sm text-gray-600 dark:text-slate-300 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-full transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300"
								title="Skip the rest of the audio (Space)"
							>
								<Volume2 className="h-4 w-4 animate-pulse text-teal-500" />
								Next card when audio finishes
								<span className="font-medium text-teal-600 dark:text-teal-400">
									Skip
								</span>
							</button>
						</div>
					)}
				</div>

				{/* Review buttons */}
				<div className="space-y-3 sm:space-y-4 compact:space-y-3 shrink-0 short:w-80 short:flex short:flex-col short:justify-end">
					{hasBeenFlipped ? (
						<div>
							<div className="grid grid-cols-4 gap-2 sm:gap-4 compact:gap-2">
								{grades.map((grade) => (
									<button
										key={grade.ease}
										onClick={() => {
											// A quick second tap on Show Answer
											// lands where the grades appear
											if (
												Date.now() -
													revealedAtRef.current <
												GRADE_TAP_GUARD_MS
											)
												return;
											handleReview(grade.ease);
										}}
										disabled={!!animationResult}
										title={`${grade.label} — next review in ${prettyPrintInterval(previewIntervals[grade.ease])}`}
										className={`relative h-16 sm:h-20 compact:h-16 px-1 sm:px-4 compact:px-1 ${grade.button} text-white font-medium rounded-xl shadow-lg hover:shadow-xl transform hover:-translate-y-0.5 active:translate-y-0 active:scale-95 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed ${
											selectedReview === grade.ease
												? `ring-4 ${grade.selected} scale-105 shadow-2xl`
												: 'disabled:opacity-50'
										}`}
									>
										<span className="absolute top-1.5 right-2 hidden pointer-fine:inline-flex compact:hidden items-center justify-center min-w-5 h-5 px-1 rounded bg-white/20 text-[11px] font-semibold leading-none">
											{grade.hint}
										</span>
										<div className="text-base sm:text-lg compact:text-base compact:max-[359px]:text-sm font-semibold leading-tight">
											{grade.label}
										</div>
										<div className="text-sm opacity-90 tabular-nums">
											{formatIntervalShort(
												previewIntervals[grade.ease]
											)}
										</div>
									</button>
								))}
							</div>
						</div>
					) : (
						<div className="text-center">
							<button
								onClick={onFlip}
								className="inline-flex items-center justify-center gap-3 w-full h-16 sm:h-20 compact:h-16 px-8 bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-medium rounded-xl shadow-lg hover:shadow-xl transform hover:-translate-y-0.5 active:translate-y-0 active:scale-95 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2"
							>
								<RotateCcw className="h-6 w-6" />
								Show Answer
								<span className="hidden pointer-fine:inline-flex items-center h-5 px-1.5 rounded bg-white/20 text-[11px] font-semibold">
									Enter
								</span>
							</button>
						</div>
					)}

					{/* Action buttons */}
					<div className="flex justify-center gap-3 flex-wrap compact:gap-2">
						<button
							onClick={handleReadAloud}
							aria-label={isPlayingAudio ? 'Pause' : 'Read aloud'}
							disabled={isLoadingAudio || !canReadAloud}
							className="relative flex items-center gap-2 px-4 compact:px-3 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:opacity-50 disabled:cursor-not-allowed"
							title={
								!canReadAloud
									? 'Sign in to listen'
									: isPlayingAudio
										? 'Pause'
										: 'Read aloud (Space)'
							}
						>
							<AudioProgressBorder
								audioRef={audioPlayerRef}
								isPlaying={isPlayingAudio}
								resetKey={`${currentCardIndex}-${isFlipped}`}
							/>
							{isLoadingAudio ? (
								<Loader2 className="h-5 w-5 animate-spin" />
							) : isPlayingAudio ? (
								<Pause className="h-5 w-5" />
							) : (
								<Volume2 className="h-5 w-5" />
							)}
							<span className="hidden sm:inline short:hidden">
								{isPlayingAudio ? 'Pause' : 'Listen'}
							</span>
						</button>
						<button
							onClick={() => onEditCard(currentCard.cardId)}
							title="Edit card"
							aria-label="Edit card"
							className="flex items-center gap-2 px-4 compact:px-3 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300"
						>
							<Edit className="h-5 w-5" />
							<span className="hidden sm:inline short:hidden">
								Edit
							</span>
						</button>
						<button
							onClick={() => setShowSettingsModal(true)}
							title="Review settings"
							aria-label="Review settings"
							className="flex items-center gap-2 px-4 compact:px-3 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300"
						>
							<Settings className="h-5 w-5" />
							<span className="hidden sm:inline short:hidden">
								Settings
							</span>
						</button>
						<button
							onClick={onUndo}
							aria-label="Undo last review"
							disabled={!canUndo || !!animationResult}
							className="flex items-center gap-2 px-4 compact:px-3 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:opacity-40 disabled:cursor-not-allowed"
							title="Undo last review (Z)"
						>
							<Undo2 className="h-5 w-5" />
							<span className="hidden sm:inline short:hidden">
								Undo
							</span>
						</button>
						<button
							onClick={() => setShowShortcuts(true)}
							className="hidden pointer-fine:flex items-center gap-2 px-4 compact:px-3 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300"
							title="Keyboard shortcuts (?)"
							aria-label="Keyboard shortcuts"
						>
							<Keyboard className="h-5 w-5" />
						</button>
						<button
							onClick={onEndReview}
							title="End review"
							aria-label="End review"
							className="flex items-center gap-2 px-4 compact:px-3 py-3 bg-red-500 hover:bg-red-600 text-white font-medium rounded-xl shadow-lg hover:shadow-xl transform hover:-translate-y-0.5 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2"
						>
							<X className="h-5 w-5" />
							<span className="hidden sm:inline short:hidden">
								End
							</span>
						</button>
					</div>
				</div>
			</div>

			{/* Settings Modal */}
			<ReviewSettingsModal
				isOpen={showSettingsModal}
				onClose={() => setShowSettingsModal(false)}
				onSave={handleSaveSettings}
				settings={readAloudSettings}
			/>

			<KeyboardShortcutsModal
				grades={grades}
				isOpen={showShortcuts}
				onClose={() => setShowShortcuts(false)}
			/>
		</div>
	);
}
