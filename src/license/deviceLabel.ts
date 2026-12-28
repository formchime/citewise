export interface KeyStore {
	load(key: string): string | null | undefined;
	save(key: string, value: string): void;
}

const STORAGE_KEY = 'citewise-install-id';

function randomHex(len: number): string {
	const bytes = new Uint8Array(Math.ceil(len / 2));
	if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
		crypto.getRandomValues(bytes);
	} else {
		for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
	}
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, len);
}

export function getDeviceLabel(store: KeyStore, platformLabel: string): string {
	let id = store.load(STORAGE_KEY) ?? '';
	if (!id || !/^[0-9a-f]{4,16}$/i.test(id)) {
		id = randomHex(6);
		store.save(STORAGE_KEY, id);
	}
	return `Obsidian – ${platformLabel} – ${id}`;
}
