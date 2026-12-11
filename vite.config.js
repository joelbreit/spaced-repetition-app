import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
	plugins: [react(), tailwindcss()],
	test: {
		// Anki days start at 4am local time; the Anki import fixtures were
		// made in UTC (src/services/anki/fixtures/trial.py)
		env: { TZ: 'UTC' },
	},
});
