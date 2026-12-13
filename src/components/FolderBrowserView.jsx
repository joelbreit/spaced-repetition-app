import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
	Plus,
	Search,
	FolderOpen,
	Play,
	Eye,
	Library,
	Folder,
	PackageOpen,
	FileInput,
	FileOutput,
	CalendarClock,
} from 'lucide-react';
import {
	DndContext,
	closestCenter,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from '@dnd-kit/core';
import {
	SortableContext,
	sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { useNotification } from '../hooks/useNotification';
import { useAppData } from '../contexts/AppDataContext';
import { useDeckOperations } from '../hooks/useDeckOperations';
import { useExportPack } from '../hooks/useExportPack';
import { useExportAnki } from '../hooks/useExportAnki';
import StudyStatistics from './StudyStatistics';
import SortableContainerItem from './SortableContainerItem';
import Breadcrumbs from './Breadcrumbs';
import IconPicker from './IconPicker';
import ImportAnkiModal from './ImportAnkiModal';
import ImportPackModal from './ImportPackModal';
import SwitchSchedulerModal from './SwitchSchedulerModal';
import {
	DEFAULT_DECK_ICON,
	DEFAULT_FOLDER_ICON,
} from '../config/containerIcons';
import { DEFAULT_CONTAINER_COLOR } from '../config/containerColors';
import { decksUnder } from '../services/folderTree';

export default function FolderBrowserView({
	onStartReview,
	onStartFolderReview,
}) {
	const { folderId } = useParams();
	const navigate = useNavigate();
	const { appData } = useAppData();
	const {
		addDeck,
		updateDeck,
		deleteDeck,
		addFolder,
		updateFolder,
		deleteFolder,
		reorderContainers,
		toggleArchiveDeck,
	} = useDeckOperations();
	const { showConfirmation } = useNotification();
	const { exportPack } = useExportPack();
	const { exportAnki, exportingAnki } = useExportAnki();

	const [newDeckName, setNewDeckName] = useState('');
	const [newDeckSymbol, setNewDeckSymbol] = useState(DEFAULT_DECK_ICON);
	const [newFolderName, setNewFolderName] = useState('');
	const [newFolderSymbol, setNewFolderSymbol] = useState(DEFAULT_FOLDER_ICON);
	const [editingId, setEditingId] = useState(null);
	const [editingName, setEditingName] = useState('');
	const [editingSymbol, setEditingSymbol] = useState('');
	const [newDeckColor, setNewDeckColor] = useState(DEFAULT_CONTAINER_COLOR);
	const [newFolderColor, setNewFolderColor] = useState(
		DEFAULT_CONTAINER_COLOR
	);
	const [editingColor, setEditingColor] = useState(DEFAULT_CONTAINER_COLOR);
	const [showNewDeckForm, setShowNewDeckForm] = useState(false);
	const [showImportPack, setShowImportPack] = useState(false);
	const [showImportAnki, setShowImportAnki] = useState(false);
	const [showSwitchScheduler, setShowSwitchScheduler] = useState(false);
	const [showNewFolderForm, setShowNewFolderForm] = useState(false);
	const [searchTerm, setSearchTerm] = useState('');

	const sensors = useSensors(
		useSensor(PointerSensor),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		})
	);

	// Get folders and decks in current folder
	const folders = (appData.folders || []).filter(
		(f) =>
			(f.parentFolderId === null && !folderId) ||
			f.parentFolderId === folderId
	);

	const decks = (appData.decks || []).filter(
		(d) =>
			(d.parentFolderId === null && !folderId) ||
			d.parentFolderId === folderId
	);

	// Helper function to recursively get all non-archived decks in a folder and its subfolders
	const getAllNonArchivedDecksInFolder = (targetFolderId) => {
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
				d.parentFolderId === targetFolderId && !(d.isArchived || false)
		);
		allDecks.push(...directDecks);

		// Get subfolders
		const subfolders = (appData.folders || []).filter(
			(f) => f.parentFolderId === targetFolderId
		);

		// Recursively get decks from subfolders
		subfolders.forEach((subfolder) => {
			const subfolderDecks = getAllNonArchivedDecksInFolder(
				subfolder.folderId
			);
			allDecks.push(...subfolderDecks);
		});

		return allDecks;
	};

	// Check if there are any non-archived decks for Study All button
	const hasNonArchivedDecks =
		getAllNonArchivedDecksInFolder(folderId || null).length > 0;

	// Combine into items array for sorting/filtering
	const allItems = [
		...folders.map((f) => ({
			id: f.folderId,
			name: f.folderName,
			symbol: f.folderSymbol,
			type: 'folder',
			...f,
		})),
		...decks.map((d) => ({
			id: d.deckId,
			name: d.deckName,
			symbol: d.deckSymbol,
			type: 'deck',
			cards: d.cards,
			...d,
		})),
	];

	// Filter items by search
	const filteredItems = searchTerm
		? allItems.filter((item) => {
				const searchLower = searchTerm.toLowerCase();
				if (item.name.toLowerCase().includes(searchLower)) return true;
				if (item.type === 'deck' && item.cards) {
					return item.cards.some(
						(card) =>
							card.front.toLowerCase().includes(searchLower) ||
							card.back.toLowerCase().includes(searchLower)
					);
				}
				return false;
			})
		: allItems;

	const handleAddDeck = () => {
		if (newDeckName.trim()) {
			addDeck(
				newDeckName.trim(),
				newDeckSymbol || DEFAULT_DECK_ICON,
				folderId || null,
				newDeckColor
			);
			setNewDeckName('');
			setNewDeckSymbol(DEFAULT_DECK_ICON);
			setNewDeckColor(DEFAULT_CONTAINER_COLOR);
			setShowNewDeckForm(false);
		}
	};

	const cancelNewDeck = () => {
		setShowNewDeckForm(false);
		setNewDeckName('');
		setNewDeckSymbol(DEFAULT_DECK_ICON);
		setNewDeckColor(DEFAULT_CONTAINER_COLOR);
	};

	const cancelNewFolder = () => {
		setShowNewFolderForm(false);
		setNewFolderName('');
		setNewFolderSymbol(DEFAULT_FOLDER_ICON);
		setNewFolderColor(DEFAULT_CONTAINER_COLOR);
	};

	// Enter submits, Escape backs out (ignoring Enter mid-IME composition)
	const submitOnEnter = (onSubmit, onCancel) => (e) => {
		if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
			e.preventDefault();
			onSubmit();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			onCancel();
		}
	};

	const handleAddFolder = () => {
		if (newFolderName.trim()) {
			addFolder(
				newFolderName.trim(),
				newFolderSymbol || DEFAULT_FOLDER_ICON,
				folderId || null,
				newFolderColor
			);
			setNewFolderName('');
			setNewFolderSymbol(DEFAULT_FOLDER_ICON);
			setNewFolderColor(DEFAULT_CONTAINER_COLOR);
			setShowNewFolderForm(false);
		}
	};

	const handleUpdate = () => {
		if (!editingName.trim()) return;

		const item = allItems.find((i) => i.id === editingId);
		if (!item) return;

		if (item.type === 'folder') {
			updateFolder(
				editingId,
				editingName.trim(),
				editingSymbol || DEFAULT_FOLDER_ICON,
				editingColor
			);
		} else {
			updateDeck(
				editingId,
				editingName.trim(),
				editingSymbol || DEFAULT_DECK_ICON,
				editingColor
			);
		}

		setEditingId(null);
		setEditingName('');
		setEditingSymbol('');
	};

	const handleDelete = async (id, type) => {
		const item = allItems.find((i) => i.id === id);
		if (!item) return;

		const confirmed = await showConfirmation({
			title: `Delete ${type === 'folder' ? 'Folder' : 'Deck'}`,
			message: `Are you sure you want to delete this ${
				type === 'folder' ? 'folder' : 'deck'
			}${type === 'deck' ? ' and all its cards' : ''}?`,
			confirmText: 'Delete',
			cancelText: 'Cancel',
			type: 'danger',
		});

		if (confirmed) {
			if (type === 'folder') {
				deleteFolder(id);
			} else {
				deleteDeck(id);
			}
		}
	};

	const handleDragEnd = (event) => {
		const { active, over } = event;

		if (!over || active.id === over.id) {
			return;
		}

		// Only allow reordering when there's no search filter
		if (searchTerm) {
			return;
		}

		const activeIndex = filteredItems.findIndex(
			(item) => item.id === active.id
		);
		const overIndex = filteredItems.findIndex(
			(item) => item.id === over.id
		);

		if (activeIndex !== -1 && overIndex !== -1) {
			reorderContainers(activeIndex, overIndex, filteredItems);
		}
	};

	const isRoot = !folderId;
	const hasDecksUnderHere = decksUnder(appData, folderId || null).length > 0;

	return (
		<div>
			{/* Breadcrumbs */}
			<Breadcrumbs folderId={folderId} />

			{/* Statistics */}
			<StudyStatistics appData={appData} folderId={folderId || null} />

			{/* Search and Study All */}
			<div className="mb-6 flex items-center gap-3">
				<div className="relative flex-1">
					<Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400 dark:text-slate-500" />
					<input
						type="text"
						placeholder="Search folders, decks and cards..."
						value={searchTerm}
						onChange={(e) => setSearchTerm(e.target.value)}
						className="w-full pl-10 pr-4 py-3 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl text-gray-900 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all duration-200"
					/>
				</div>
				{hasNonArchivedDecks && (
					<button
						onClick={() =>
							navigate(
								folderId
									? `/folder/${folderId}/cards`
									: `/folder/root/cards`
							)
						}
						className="flex items-center gap-2 px-4 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200"
					>
						<Eye className="h-5 w-5" />
						<span className="hidden sm:inline">View All Cards</span>
					</button>
				)}
				{onStartFolderReview && hasNonArchivedDecks && (
					<button
						onClick={() => onStartFolderReview(folderId || null)}
						className="flex items-center gap-2 px-6 py-3 bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-medium rounded-xl shadow-lg hover:shadow-xl transform hover:-translate-y-0.5 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2 whitespace-nowrap"
					>
						<Play className="h-5 w-5" />
						Study All
					</button>
				)}
			</div>

			{/* Create Forms */}
			<div className="mb-6 flex gap-3 flex-wrap">
				{showNewFolderForm ? (
					<div className="flex-1 min-w-[300px] rounded-xl border-2 border-dashed border-gray-200 dark:border-slate-700 p-6 bg-gray-50 dark:bg-slate-700/50">
						<h3 className="mb-4 text-lg font-semibold text-gray-900 dark:text-slate-100">
							Create New Folder
						</h3>
						<div className="flex flex-wrap gap-3">
							<div className="flex flex-1 min-w-[12rem] gap-3">
								<IconPicker
									value={newFolderSymbol}
									onChange={setNewFolderSymbol}
									isFolder
									color={newFolderColor}
									onColorChange={setNewFolderColor}
								/>
								<input
									type="text"
									placeholder="Folder name..."
									value={newFolderName}
									onChange={(e) =>
										setNewFolderName(e.target.value)
									}
									onKeyDown={submitOnEnter(
										handleAddFolder,
										cancelNewFolder
									)}
									autoFocus
									className="flex-1 min-w-0 px-4 py-3 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl text-gray-900 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all duration-200"
								/>
							</div>
							<div className="flex gap-3 ml-auto">
								<button
									onClick={handleAddFolder}
									className="px-6 py-3 bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-medium rounded-xl shadow-lg hover:shadow-xl transform hover:-translate-y-0.5 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2"
								>
									Create
								</button>
								<button
									onClick={cancelNewFolder}
									className="px-6 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300"
								>
									Cancel
								</button>
							</div>
						</div>
					</div>
				) : (
					<button
						onClick={() => setShowNewFolderForm(true)}
						className="flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-lg transition-colors duration-200"
					>
						<FolderOpen className="h-5 w-5" />
						Create Folder
					</button>
				)}

				{showNewDeckForm ? (
					<div className="flex-1 min-w-[300px] rounded-xl border-2 border-dashed border-gray-200 dark:border-slate-700 p-6 bg-gray-50 dark:bg-slate-700/50">
						<h3 className="mb-4 text-lg font-semibold text-gray-900 dark:text-slate-100">
							Create New Deck
						</h3>
						<div className="flex flex-wrap gap-3">
							<div className="flex flex-1 min-w-[12rem] gap-3">
								<IconPicker
									value={newDeckSymbol}
									onChange={setNewDeckSymbol}
									color={newDeckColor}
									onColorChange={setNewDeckColor}
								/>
								<input
									type="text"
									placeholder="Deck name..."
									value={newDeckName}
									onChange={(e) =>
										setNewDeckName(e.target.value)
									}
									onKeyDown={submitOnEnter(
										handleAddDeck,
										cancelNewDeck
									)}
									autoFocus
									className="flex-1 min-w-0 px-4 py-3 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl text-gray-900 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all duration-200"
								/>
							</div>
							<div className="flex gap-3 ml-auto">
								<button
									onClick={handleAddDeck}
									className="px-6 py-3 bg-linear-to-r from-teal-500 to-cyan-500 hover:from-teal-600 hover:to-cyan-600 text-white font-medium rounded-xl shadow-lg hover:shadow-xl transform hover:-translate-y-0.5 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2"
								>
									Create
								</button>
								<button
									onClick={cancelNewDeck}
									className="px-6 py-3 bg-gray-100 hover:bg-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-200 font-medium rounded-xl transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-gray-300"
								>
									Cancel
								</button>
							</div>
						</div>
					</div>
				) : (
					<button
						onClick={() => setShowNewDeckForm(true)}
						className="flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-lg transition-colors duration-200"
					>
						<Plus className="h-5 w-5" />
						Create Deck
					</button>
				)}

				{!showNewFolderForm && !showNewDeckForm && (
					<button
						onClick={() => setShowImportPack(true)}
						title="Import folders, decks and cards from a pack file, e.g. one an AI agent wrote"
						className="flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-lg transition-colors duration-200"
					>
						<PackageOpen className="h-5 w-5" />
						Import Pack
					</button>
				)}

				{!showNewFolderForm && !showNewDeckForm && (
					<button
						onClick={() => exportAnki(folderId ? { folderId } : {})}
						disabled={exportingAnki}
						title={
							folderId
								? 'Export this folder to Anki (.apkg), with review history and due dates'
								: 'Export everything to Anki (.apkg), with review history and due dates'
						}
						className="flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-lg transition-colors duration-200 disabled:opacity-50"
					>
						<FileOutput className="h-5 w-5" />
						{exportingAnki ? 'Exporting…' : 'Export to Anki'}
					</button>
				)}

				{!showNewFolderForm && !showNewDeckForm && !folderId && (
					<button
						onClick={() => setShowImportAnki(true)}
						title="Bring back reviews, due dates, edits and new notes from an Anki package (.apkg)"
						className="flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-lg transition-colors duration-200"
					>
						<FileInput className="h-5 w-5" />
						Import from Anki
					</button>
				)}

				{!showNewFolderForm &&
					!showNewDeckForm &&
					hasDecksUnderHere && (
						<button
							onClick={() => setShowSwitchScheduler(true)}
							title={
								folderId
									? "Change the scheduler of this folder's decks, or of any decks you pick"
									: 'Change the scheduler of all your decks, or of any you pick'
							}
							className="flex items-center gap-2 px-4 py-2 text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-lg transition-colors duration-200"
						>
							<CalendarClock className="h-5 w-5" />
							Change Scheduler
						</button>
					)}
			</div>
			{showSwitchScheduler && (
				<SwitchSchedulerModal
					initialFolderId={folderId || null}
					onClose={() => setShowSwitchScheduler(false)}
				/>
			)}
			{showImportAnki && (
				<ImportAnkiModal onClose={() => setShowImportAnki(false)} />
			)}
			{showImportPack && (
				<ImportPackModal
					parentFolderId={folderId || null}
					onClose={() => setShowImportPack(false)}
				/>
			)}

			{/* Items Grid */}
			{filteredItems.length === 0 ? (
				<div className="col-span-full py-12 text-center animate-fade-in">
					{searchTerm ? (
						<Search className="mx-auto h-16 w-16 mb-4 text-gray-300 dark:text-slate-600" />
					) : isRoot ? (
						<Library className="mx-auto h-16 w-16 mb-4 text-gray-300 dark:text-slate-600" />
					) : (
						<Folder className="mx-auto h-16 w-16 mb-4 text-gray-300 dark:text-slate-600" />
					)}
					<p className="text-lg text-gray-500 dark:text-gray-400 mb-2">
						{searchTerm
							? 'No folders or decks found matching your search.'
							: isRoot
								? 'No folders or decks yet. Create your first one!'
								: 'This folder is empty.'}
					</p>
					{!searchTerm && (
						<p className="text-sm text-gray-400 dark:text-gray-500">
							Start building your knowledge base!
						</p>
					)}
				</div>
			) : (
				<DndContext
					sensors={sensors}
					collisionDetection={closestCenter}
					onDragEnd={handleDragEnd}
				>
					<SortableContext
						items={filteredItems.map((item) => item.id)}
					>
						<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
							{filteredItems.map((item) => (
								<SortableContainerItem
									key={item.id}
									item={item}
									type={item.type}
									editingId={editingId}
									editingName={editingName}
									editingSymbol={editingSymbol}
									setEditingId={setEditingId}
									setEditingName={setEditingName}
									setEditingSymbol={setEditingSymbol}
									editingColor={editingColor}
									setEditingColor={setEditingColor}
									handleUpdate={handleUpdate}
									handleDelete={(id) =>
										handleDelete(id, item.type)
									}
									onStartReview={onStartReview}
									onStartFolderReview={onStartFolderReview}
									onToggleArchive={
										item.type === 'deck'
											? toggleArchiveDeck
											: undefined
									}
									onExport={(id) =>
										exportPack(
											item.type === 'deck'
												? { deckId: id }
												: { folderId: id }
										)
									}
									isDraggable={!searchTerm}
									appData={appData}
								/>
							))}
						</div>
					</SortableContext>
				</DndContext>
			)}
		</div>
	);
}
