import { forwardRef } from 'react';
import { Star, Flag } from 'lucide-react';
import ContainerIcon from '../ContainerIcon';
import CardText from '../CardText';
import { getContainerColor } from '../../config/containerColors';
import { hasBlockMarkdown } from '../../services/markdown';

// Short prompts read best big and centered; paragraphs and lists read best
// smaller and left-aligned, so size the text to fit what's on the card.
// Lists, tables, quotes and code read best left-aligned at any length.
function getTextClasses(text = '') {
	const length = text.length;
	const lineCount = text.split('\n').length;
	const align =
		lineCount > 2 || length > 400 || hasBlockMarkdown(text)
			? 'text-left'
			: 'text-center';
	if (length <= 40 && lineCount <= 2) {
		return `text-3xl sm:text-4xl leading-snug ${align}`;
	}
	if (length <= 150) return `text-xl sm:text-2xl leading-relaxed ${align}`;
	if (length <= 400) return `text-lg sm:text-xl leading-relaxed ${align}`;
	return `text-base sm:text-lg leading-relaxed ${align}`;
}

const CardSide = forwardRef(function CardSide(
	{
		side,
		text,
		cloze, // CardText cloze props for a cloze card, or null
		animationResult,
		animationColor,
		isStarred,
		isFlagged,
		onToggleStar,
		onToggleFlag,
		cardId,
		transform,
		deckName,
		deckSymbol,
		deckColor,
		stats,
	},
	ref
) {
	return (
		<div
			ref={ref}
			className={`backdrop-blur-lg bg-white/80 dark:bg-slate-800/80 border border-white/20 dark:border-slate-700/50 rounded-2xl shadow-2xl min-h-[100px] compact:min-h-0 relative overflow-hidden transition-all flex flex-col ${
				animationResult ? animationColor : ''
			}`}
			style={{
				backfaceVisibility: 'hidden',
				WebkitBackfaceVisibility: 'hidden',
				transform: transform,
				gridArea: '1 / 1',
				transitionDuration: '0.6s',
			}}
		>
			{/* Header */}
			<div className="flex items-center justify-between px-4 py-3 border-b border-gray-200/50 dark:border-slate-700/50 bg-gray-50/50 dark:bg-slate-900/30">
				{/* Deck Name */}
				<div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 min-w-0 flex-1">
					<span
						className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${getContainerColor(deckColor).tile}`}
					>
						<ContainerIcon
							name={deckSymbol}
							className="h-3.5 w-3.5"
						/>
					</span>
					<span className="truncate font-medium">
						{deckName || 'Deck'}
					</span>
				</div>

				{/* Side Label */}
				<div className="px-3 py-1 bg-teal-100 dark:bg-teal-900/40 rounded-full">
					<span className="text-xs font-semibold uppercase tracking-wide text-teal-700 dark:text-teal-300">
						{side}
					</span>
				</div>

				{/* Star & Flag Buttons */}
				<div className="flex items-center gap-1 ml-4">
					<button
						onClick={(e) => {
							e.stopPropagation();
							if (onToggleStar) {
								onToggleStar(cardId);
							}
						}}
						className={`p-1.5 rounded-lg transition-all duration-200 ${
							isStarred
								? 'bg-yellow-100 dark:bg-yellow-900/30 text-yellow-600 dark:text-yellow-400 hover:bg-yellow-200 dark:hover:bg-yellow-900/50'
								: 'text-gray-400 dark:text-slate-500 hover:bg-gray-100 dark:hover:bg-slate-700 hover:text-yellow-500 dark:hover:text-yellow-400'
						}`}
						title={isStarred ? 'Unstar card' : 'Star card'}
					>
						<Star
							className={`h-4 w-4 ${isStarred ? 'fill-current' : ''}`}
						/>
					</button>
					<button
						onClick={(e) => {
							e.stopPropagation();
							if (onToggleFlag) {
								onToggleFlag(cardId);
							}
						}}
						className={`p-1.5 rounded-lg transition-all duration-200 ${
							isFlagged
								? 'bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400 hover:bg-orange-200 dark:hover:bg-orange-900/50'
								: 'text-gray-400 dark:text-slate-500 hover:bg-gray-100 dark:hover:bg-slate-700 hover:text-orange-500 dark:hover:text-orange-400'
						}`}
						title={isFlagged ? 'Unflag card' : 'Flag card'}
					>
						<Flag
							className={`h-4 w-4 ${isFlagged ? 'fill-current' : ''}`}
						/>
					</button>
				</div>
			</div>

			{/* Content */}
			{/* m-auto centers short content but lets long content scroll from the top.
			    On a phone the card fills the space above the buttons instead of
			    capping at 55vh. Keyed by card so each new card starts at the top. */}
			<div
				key={cardId}
				className="flex-1 flex min-h-[180px] max-h-[55vh] compact:min-h-0 compact:max-h-none overflow-y-auto overscroll-contain p-6 compact:p-5"
			>
				<div
					className={`m-auto w-full max-w-prose break-words font-medium text-gray-900 dark:text-white ${getTextClasses(text)}`}
				>
					<CardText text={text} cloze={cloze} />
				</div>
			</div>

			{/* Footer - Stats */}
			{/* Turned sideways there's too little height to spare for stats */}
			{stats && (
				<div className="short:hidden px-4 py-2.5 border-t border-gray-200/50 dark:border-slate-700/50 bg-gray-50/50 dark:bg-slate-900/30">
					<div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs">
						{stats.map((stat, index) => (
							<div
								key={index}
								className="flex items-center gap-1.5"
							>
								{stat.icon}
								<span
									className={`font-medium ${stat.valueColor || 'text-gray-600 dark:text-gray-400'}`}
								>
									{stat.value}
								</span>
								{stat.label && (
									<span className="text-gray-500 dark:text-gray-500">
										{stat.label}
									</span>
								)}
							</div>
						))}
					</div>
				</div>
			)}

			{/* Click to flip hint */}
			<div className="absolute bottom-12 left-4 text-xs text-gray-400 dark:text-gray-500 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
				Click to flip
			</div>
		</div>
	);
});

export default CardSide;
