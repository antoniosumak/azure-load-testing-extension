// The results model of this extension. The pipeline writes nothing extension-specific: it publishes the k6 results folder
// as the artifact loadtest-results-<jobAttempt> (<test>.<profile>.<runId>/summary.json, plus report.html for non-smoke runs),
// and the extension converts those raw k6 summaries into one TLoadTestResult per (scope, profile, account, env).

import type {
	TAccount,
	TBaseline,
	TEndpointMetrics,
	TLoadTestResult,
	TProfile,
	TRowStatus,
	TRunCheck,
	TRunStatus,
	TScopeKind,
	TStartRunRequest
} from './contract.types.ts';

export const ARTIFACT_PREFIX = 'loadtest-results-';

export const PROFILES: Array<TProfile> = ['smoke', 'rate', 'load'];
export const ACCOUNTS: Array<TAccount> = ['admin', 'agent', 'processor'];
export const SCOPE_KINDS: Array<TScopeKind> = ['screen', 'workflow', 'all-screens', 'everything'];

// 'screen:book-of-business' -> 'Book of business', 'all-screens' -> 'All screens'.
export function scopeLabel(id: string) {
	const name = (id.split(':')[1] ?? id).replaceAll('-', ' ');
	return name.charAt(0).toUpperCase() + name.slice(1);
}

export const resultKey = (
	m: Pick<TLoadTestResult['meta'], 'scope' | 'profile' | 'account' | 'env'>
) => `${m.scope}.${m.profile}.${m.account}.${m.env}`;

// --- Regression rules (same as loadtests/tools/compare.mjs) ---
export const P95_TOLERANCE = 0.25;
export const FAIL_TOLERANCE_PT = 1;
export const RUN_STATUSES: Array<TRunStatus> = ['ok', 'regressed', 'failing', 'no-baseline'];

type TRow = { failPct: number; p95: number };

// failing beats regressed: a row that fails more than the tolerance is failing whatever its p95 did.
export function rowStatus(run: TRow, base: TRow | undefined): TRowStatus {
	if (!base) {
		return run.failPct > FAIL_TOLERANCE_PT ? 'failing' : 'new';
	}
	if (run.failPct > base.failPct + FAIL_TOLERANCE_PT) {
		return 'failing';
	}
	if (run.p95 > base.p95 * (1 + P95_TOLERANCE)) {
		return 'regressed';
	}
	return 'ok';
}

// A failed k6 threshold fails the run whatever the baseline says: it is the test author's own pass mark.
export function runStatus(result: TLoadTestResult, baseline: TBaseline | undefined): TRunStatus {
	const base = new Map(baseline?.endpoints.map(e => [epKey(e), e]));
	const statuses = result.endpoints.map(e => rowStatus(e, base.get(epKey(e))));
	if (statuses.includes('failing') || failedThresholds(result).length) {
		return 'failing';
	}
	if (!baseline) {
		return 'no-baseline';
	}
	return statuses.includes('regressed') ? 'regressed' : 'ok';
}

export const epKey = (e: Pick<TEndpointMetrics, 'name' | 'screen'>) =>
	e.screen ? `${e.screen}|${e.name}` : e.name;

export const slowest = (r: TLoadTestResult) =>
	r.endpoints.reduce<TEndpointMetrics | undefined>(
		(a, e) => (!a || e.p95 > a.p95 ? e : a),
		undefined
	);
export const screenP95 = (r: TLoadTestResult) => Math.max(0, ...r.screens.map(s => s.p95));
export const failedThresholds = (r: Pick<TLoadTestResult, 'thresholds'>) =>
	(r.thresholds ?? []).filter(t => !t.ok);
export const failPct = (r: TLoadTestResult) =>
	r.totals.requests ? (r.totals.failed / r.totals.requests) * 100 : 0;

// --- Heavy-run guard (heavy runs need a time window agreed with the API owner) ---
export const FREE_RATE_MAX = 12; // per minute
export const CAP_RATE = 120;
export const CAP_VUS = 200;
export const HEAVY_TAG = 'loadtest-heavy';

export function checkRun(r: TStartRunRequest): TRunCheck {
	if (!r.env) {
		return { error: 'Pick an environment to run in.', heavy: false };
	}
	if (/^(screen|workflow):$/.test(r.scope)) {
		return { error: 'Name the screen or workflow to run.', heavy: false };
	}
	if (!r.accounts.length) {
		return { error: 'Pick at least one account.', heavy: false };
	}
	if (r.rate < 1 || r.rate > CAP_RATE) {
		return { error: `Rate must be 1-${CAP_RATE} per minute.`, heavy: false };
	}
	if (r.vus < 1 || r.vus > CAP_VUS) {
		return { error: `VUs must be 1-${CAP_VUS}.`, heavy: false };
	}
	// Same rule as the pipeline's "Check load caps" step; VUs only drive the load profile, which is heavy already.
	const heavy = r.profile === 'load' || (r.profile === 'rate' && r.rate > FREE_RATE_MAX);
	if (heavy && !r.windowAgreed) {
		return { error: 'Heavy run: confirm a time window is agreed with the API owner.', heavy };
	}
	return { heavy };
}

// --- Extension Data Service documents (collection scope, shared by the project) ---
export const RUNS_COLLECTION = 'runs';
export const BASELINES_COLLECTION = 'baselines';
export const CONFIG_COLLECTION = 'config';
export const NOTES_COLLECTION = 'notes';
export const ALERT_LIMITS_COLLECTION = 'alertLimits';
