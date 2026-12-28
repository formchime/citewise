/**
 * Applies a SQLite write-ahead log to an in-memory copy of the database.
 * The original files are never opened for writing.
 */
export function applyWal(db: Uint8Array, wal: Uint8Array | undefined): Uint8Array {
	const fixHeader = (b: Uint8Array) => {
		// sql.js cannot open a WAL-mode database; mark the private copy as rollback mode.
		if (b.length > 19 && b[18] === 2) { b[18] = 1; b[19] = 1; }
		return b;
	};
	if (!wal || wal.length < 32) return fixHeader(db.slice());
	const hv = new DataView(wal.buffer, wal.byteOffset, wal.byteLength);
	const magic = hv.getUint32(0);
	if (magic !== 0x377f0682 && magic !== 0x377f0683) return fixHeader(db.slice());
	const little = magic === 0x377f0682;
	const pageSize = hv.getUint32(8);
	if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) return fixHeader(db.slice());
	const salt1 = hv.getUint32(16), salt2 = hv.getUint32(20);

	let s0 = 0, s1 = 0;
	const sum = (off: number, len: number) => {
		for (let i = off; i < off + len; i += 8) {
			const x0 = hv.getUint32(i, little), x1 = hv.getUint32(i + 4, little);
			s0 = (s0 + x0 + s1) >>> 0;
			s1 = (s1 + x1 + s0) >>> 0;
		}
	};
	sum(0, 24);
	if (s0 !== hv.getUint32(24) || s1 !== hv.getUint32(28)) return fixHeader(db.slice());

	const frame = 24 + pageSize;
	const committed: [number, number][] = [];
	let pending: [number, number][] = [];
	let dbPages = 0;
	for (let off = 32; off + frame <= wal.length; off += frame) {
		const pg = hv.getUint32(off), commit = hv.getUint32(off + 4);
		if (pg === 0 || hv.getUint32(off + 8) !== salt1 || hv.getUint32(off + 12) !== salt2) break;
		sum(off, 8);
		sum(off + 24, pageSize);
		if (s0 !== hv.getUint32(off + 16) || s1 !== hv.getUint32(off + 20)) break;
		pending.push([pg, off + 24]);
		if (commit) { for (const p of pending) committed.push(p); pending = []; dbPages = commit; }
	}
	if (!committed.length) return fixHeader(db.slice());
	const out = new Uint8Array(dbPages * pageSize);
	out.set(db.subarray(0, Math.min(db.length, out.length)));
	for (const [pg, off] of committed) if (pg <= dbPages) out.set(wal.subarray(off, off + pageSize), (pg - 1) * pageSize);
	return fixHeader(out);
}
