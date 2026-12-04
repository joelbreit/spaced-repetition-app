import { useCallback, useState } from 'react';
import { useAppData } from '../contexts/AppDataContext';
import { useNotification } from './useNotification';
import { buildPack, packFile } from '../services/pack';
import { getMediaBlob } from '../services/media';

/**
 * Download a folder or deck as a pack (see buildPack in services/pack.js)
 * @returns {{ exportPack: (scope: {folderId?: string, deckId?: string})
 *   => Promise<void>, exporting: boolean }}
 */
export function useExportPack() {
	const { appData } = useAppData();
	const { showSuccess, showWarning, showError } = useNotification();
	const [exporting, setExporting] = useState(false);

	const exportPack = useCallback(
		async (scope) => {
			setExporting(true);
			try {
				const { pack, mediaNames, notices } = buildPack(appData, scope);
				const { blob, fileName } = await packFile(
					pack,
					mediaNames,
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
				if (notices.length) {
					showWarning(
						notices
							.slice(0, 3)
							.map((n) => n.message)
							.join('\n') +
							(notices.length > 3
								? `\n…and ${notices.length - 3} more`
								: ''),
						`Exported ${fileName}, with ${notices.length} warning${notices.length === 1 ? '' : 's'}`
					);
				} else {
					showSuccess(
						'Import it again (after editing) to update these items in place.',
						`Exported ${fileName}`
					);
				}
			} catch (error) {
				console.error('Pack export failed:', error);
				showError(error.message, 'Export failed');
			} finally {
				setExporting(false);
			}
		},
		[appData, showSuccess, showWarning, showError]
	);

	return { exportPack, exporting };
}
