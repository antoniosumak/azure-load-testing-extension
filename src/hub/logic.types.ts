import type {
	TAccount,
	TBaseline,
	TProfile,
	TRunIndexEntry,
	TRunStatus
} from '../../shared/contract.types.ts';

export interface TRunFilter {
	account?: TAccount;
	env?: string;
	profile?: TProfile;
	scope?: string;
	status?: TRunStatus;
}

export type TMetric = 'endpoint' | 'screen' | 'fail' | 'rps' | 'requests';

export interface TSeriesOf {
	endpoint?: string;
	metric: TMetric;
}

export interface TTrendPoint {
	run: TRunIndexEntry;
	value: number;
}

export interface TBox {
	bottom: number;
	left: number;
	right: number;
	top: number;
}

export interface TBaselineRow {
	account: TAccount;
	baseline?: TBaseline;
	env: string;
	key: string;
	profile: TProfile;
	scope: string;
}
