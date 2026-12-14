export interface TZipEntry {
	name: string;
	read(): Promise<Uint8Array>;
}
