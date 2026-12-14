// Minimal zip reader for the pipeline artifact download: central directory, stored and deflated entries, no zip64.
import type { TZipEntry } from './zip.types.ts';

const inflateRaw = async (data: Uint8Array) =>
	new Uint8Array(
		await new Response(
			new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
		).arrayBuffer()
	);

export function unzip(bytes: Uint8Array): Array<TZipEntry> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	// The end-of-central-directory record sits in the last 22 bytes plus a comment of up to 64 KiB.
	let eocd = -1;
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xff_ff); i--) {
		if (view.getUint32(i, true) === 0x06_05_4b_50) {
			eocd = i;
			break;
		}
	}
	if (eocd < 0) {
		throw new Error('Not a zip file.');
	}
	const count = view.getUint16(eocd + 10, true);
	let p = view.getUint32(eocd + 16, true);
	if (count === 0xff_ff || p === 0xff_ff_ff_ff) {
		throw new Error('Zip64 archives are not supported.');
	}

	const decoder = new TextDecoder();
	const entries: Array<TZipEntry> = [];
	for (let n = 0; n < count; n++) {
		if (view.getUint32(p, true) !== 0x02_01_4b_50) {
			throw new Error('Corrupt zip central directory.');
		}
		const method = view.getUint16(p + 10, true);
		const size = view.getUint32(p + 20, true);
		const nameLen = view.getUint16(p + 28, true);
		const extraLen = view.getUint16(p + 30, true);
		const commentLen = view.getUint16(p + 32, true);
		const local = view.getUint32(p + 42, true);
		const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
		p += 46 + nameLen + extraLen + commentLen;
		entries.push({
			name,
			read: async () => {
				// Sizes come from the central directory: the local header's may be zero when a data descriptor follows.
				const start =
					local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
				const data = bytes.subarray(start, start + size);
				if (method === 0) {
					return data;
				}
				if (method === 8) {
					return inflateRaw(data);
				}
				throw new Error(`Unsupported zip compression method ${method} for ${name}.`);
			}
		});
	}
	return entries;
}
