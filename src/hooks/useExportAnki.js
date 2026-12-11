import { useCallback, useState } from 'react';
import { useAppData } from '../contexts/AppDataContext';
import { useNotification } from './useNotification';
import { getMediaBlob } from '../services/media';

const IMPORT_TIP =
	'In Anki, use File → Import and turn on "Import any learning progress" to bring your reviews and due dates.';

/**
 * Download a deck, a folder or everything as an Anki package (.apkg), with
 * scheduling and review history (see services/anki)
 * @returns {{ exportAnki: (scope: {folderId?: string, deckId?: string})
 *   => Promise<void>, exportingAnki: boolean }}
 */
export function useExportAnki() {
	const { appData } = useAppData();
	const { showSuccess, showWarning, showError } = useNotification();
	const [exportingAnki, setExportingAnki] = useState(false);

	const exportAnki = useCallback(
		async (scope = {}) => {
			setExportingAnki(true);
			try {
				// sql.js and marked load only when exporting
				const { exportToAnki } = await import('../services/anki');
				const { blob, fileName, notices, counts } = await exportToAnki(
					appData,
					scope,
					getMediaBlob
				);
				const url = URL.createObjectURL(blob);
				const link = document.createElement('a');
				link.href = url;
				link.download = fileName;
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
				URL.revokeObjectURL(url);
				const summary = `${counts.cards} card${counts.cards === 1 ? '' : 's'} and ${counts.reviews} review${counts.reviews === 1 ? '' : 's'}`;
				if (notices.length) {
					showWarning(
						notices.slice(0, 3).join('\n') +
							(notices.length > 3
								? `\n…and ${notices.length - 3} more`
								: '') +
							`\n${IMPORT_TIP}`,
						`Exported ${summary} to ${fileName}, with ${notices.length} warning${notices.length === 1 ? '' : 's'}`
					);
				} else {
					showSuccess(
						IMPORT_TIP,
						`Exported ${summary} to ${fileName}`
					);
				}
			} catch (error) {
				console.error('Anki export failed:', error);
				showError(error.message, 'Anki export failed');
			} finally {
				setExportingAnki(false);
			}
		},
		[appData, showSuccess, showWarning, showError]
	);

	return { exportAnki, exportingAnki };
}
