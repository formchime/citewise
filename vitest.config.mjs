import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export default defineConfig({
	plugins: [{
		name: 'assets', enforce: 'pre',
		resolveId(id, importer) {
			if (id === './wasm' && importer?.includes('/src/core/')) return fileURLToPath(new URL('./test/wasm.ts', import.meta.url));
		},
		load(id) {
			if (/\.(csl|xml)$/.test(id)) return 'export default ' + JSON.stringify(readFileSync(id, 'utf8'));
		},
	}],
	test: { include: ['test/**/*.test.ts'], testTimeout: 60000 },
});
