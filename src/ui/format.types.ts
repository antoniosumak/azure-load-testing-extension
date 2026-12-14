import type { TRowStatus } from '../../shared/contract.types.ts';

export interface TRow<T> {
	base?: { failPct: number; p95: number };
	item: T;
	status: TRowStatus;
}
