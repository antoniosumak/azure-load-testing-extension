import {
	ACCOUNTS,
	epKey,
	FREE_RATE_MAX,
	P95_TOLERANCE,
	PROFILES,
	resultKey,
	RUN_STATUSES,
	scopeLabel
} from '../../shared/contract.ts';
import type {
	TAccount,
	TBaseline,
	TProfile,
	TRunIndexEntry,
	TRunStatus,
	TStartRunRequest
} from '../../shared/contract.types.ts';
import type { TAlertRule } from '../ui/alerts.types.ts';
import type {
	TBaselineRow,
	TBox,
	TMetric,
	TRunFilter,
	TSeriesOf,
	TTrendPoint
} from './logic.types.ts';

export const ACCOUNT_LABEL = {
	admin: 'Administrator',
	agent: 'Agent',
	processor: 'Processor'
} satisfies Record<TAccount, string>;
export const STATUS_LABEL = {
	failing: 'Failing',
	'no-baseline': 'No baseline',
	ok: 'Within baseline',
	regressed: 'Regressed'
} satisfies Record<TRunStatus, string>;
export const TIMEOUT_MS = 30_000;

export const fmtMs = (ms: number) =>
	ms < 1000 ? `${Math.round(ms)} ms` : `${Number((ms / 1000).toPrecision(3))} s`;
export function fmtPct(p: number): string {
	if (p === 0) {
		return '0%';
	}
	if (p < 10) {
		return `${p.toFixed(1)}%`;
	}
	return `${Math.round(p)}%`;
}
export const fmtCount = (n: number) => n.toLocaleString('en-US');
const DAY = { day: 'numeric', month: 'short' } as const;
export const fmtDay = (iso: string) => new Date(iso).toLocaleString('en-US', DAY);
export const fmtWhen = (iso: string) =>
	new Date(iso).toLocaleString('en-US', {
		...DAY,
		hour: '2-digit',
		hourCycle: 'h23',
		minute: '2-digit'
	});

export const filterRuns = (runs: Array<TRunIndexEntry>, f: TRunFilter) =>
	runs.filter(
		r =>
			(!f.scope || r.scope === f.scope) &&
			(!f.account || r.account === f.account) &&
			(!f.env || r.env === f.env) &&
			(!f.profile || r.profile === f.profile) &&
			(!f.status || r.status === f.status)
	);

export const newestFirst = (runs: Array<TRunIndexEntry>) =>
	[...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));

// The filter options a set of runs actually has, in contract order.
export function filterOptions(runs: Array<TRunIndexEntry>) {
	const has = <T>(pick: (r: TRunIndexEntry) => T) => new Set(runs.map(pick));
	const scopes = has(r => r.scope),
		accounts = has(r => r.account),
		envs = has(r => r.env),
		profiles = has(r => r.profile),
		statuses = has(r => r.status);
	return {
		account: ACCOUNTS.filter(a => accounts.has(a)).map((a): [TAccount, string] => [
			a,
			ACCOUNT_LABEL[a]
		]),
		env: [...envs]
			.filter(Boolean)
			.sort((a, b) => a.localeCompare(b))
			.map((e): [string, string] => [e, e]),
		profile: PROFILES.filter(p => profiles.has(p)).map((p): [TProfile, string] => [p, p]),
		scope: [...scopes].map((s): [string, string] => [s, scopeLabel(s)]),
		status: RUN_STATUSES.filter(s => statuses.has(s)).map((s): [TRunStatus, string] => [
			s,
			STATUS_LABEL[s]
		])
	};
}

// --- Trends ---

export const METRICS: Array<{ id: TMetric; label: string }> = [
	{ id: 'endpoint', label: 'Endpoint p95' },
	{ id: 'screen', label: 'Screen p95' },
	{ id: 'fail', label: 'Fail rate' },
	{ id: 'rps', label: 'Throughput' },
	{ id: 'requests', label: 'Requests' }
];
export const isP95 = (m: TMetric) => m === 'endpoint' || m === 'screen';
export function fmtMetric(m: TMetric, v: number): string {
	if (isP95(m)) {
		return fmtMs(v);
	}
	if (m === 'fail') {
		return fmtPct(v);
	}
	if (m === 'rps') {
		return `${v < 10 ? v.toFixed(1) : Math.round(v)} req/s`;
	}
	return fmtCount(v);
}

function metricValue(r: TRunIndexEntry, { endpoint, metric }: TSeriesOf): number | undefined {
	if (metric === 'endpoint') {
		return endpoint ? r.endpoints[endpoint]?.p95 : undefined;
	}
	if (metric === 'screen') {
		return r.screenP95;
	}
	if (metric === 'rps') {
		return r.rps;
	}
	return metric === 'fail' ? r.failPct : r.requests;
}

// One point per run, oldest first; runs that did not call the endpoint are left out.
export function trendSeries(runs: Array<TRunIndexEntry>, of: TSeriesOf): Array<TTrendPoint> {
	return [...runs]
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt))
		.flatMap(run => {
			const v = metricValue(run, of);
			return v === undefined ? [] : [{ run, value: v }];
		});
}

export const endpointNames = (runs: Array<TRunIndexEntry>) =>
	[...new Set(runs.flatMap(r => Object.keys(r.endpoints)))].sort((a, b) => a.localeCompare(b));

// The newest run's slowest endpoint: the one most worth watching.
export function defaultEndpoint(runs: Array<TRunIndexEntry>): string | undefined {
	const names = endpointNames(runs);
	const latest = newestFirst(runs).find(r => r.slowest && names.includes(r.slowest.name));
	return latest?.slowest?.name ?? names[0];
}

function niceStep(raw: number) {
	const pow = 10 ** Math.floor(Math.log10(raw));
	return ([1, 2, 2.5, 5, 10].find(m => m * pow >= raw) ?? 10) * pow;
}

const TICK_COUNT = 4;

// Y axis top and ticks. The timeout line joins the axis only once p95 reaches half of it, so small p95s keep their detail.
export function yAxis(values: Array<number>, metric: TMetric) {
	let max = Math.max(0, ...values);
	if (isP95(metric) && max >= TIMEOUT_MS / 2) {
		max = Math.max(max, TIMEOUT_MS);
	}
	if (metric === 'fail') {
		max = Math.max(max, 1);
	}
	if (max === 0) {
		max = 1;
	}
	const step = niceStep(max / TICK_COUNT);
	const top = Math.ceil(max / step - 1e-9) * step;
	return {
		ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step),
		timeout: isP95(metric) && top >= TIMEOUT_MS,
		top
	};
}

export function chartGeometry(values: Array<number>, { box, yTop }: { box: TBox; yTop: number }) {
	const step = values.length > 1 ? (box.right - box.left) / (values.length - 1) : 0;
	const xs = values.map((_, i) =>
		values.length > 1 ? box.left + i * step : (box.left + box.right) / 2
	);
	const y = (v: number) => box.bottom - (v / yTop) * (box.bottom - box.top);
	const ys = values.map(y);
	const line = xs.map((x, i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${ys[i].toFixed(1)}`).join(' ');
	const area = xs.length
		? `${line} L${xs.at(-1)!.toFixed(1)},${box.bottom} L${xs[0].toFixed(1)},${box.bottom} Z`
		: '';
	return { area, line, step: step || box.right - box.left, xs, y, ys };
}

export const RANGE_RUNS = 10;
const RANGE_MIN_RUNS = 5;

function quantile(sorted: Array<number>, q: number) {
	const at = (sorted.length - 1) * q;
	const lo = Math.floor(at);
	return sorted[lo] + (sorted[Math.ceil(at)] - sorted[lo]) * (at - lo);
}

// The normal range of a p95 series: the middle half of the last RANGE_RUNS values, widened by one IQR each side for
// run-to-run noise. Undefined below RANGE_MIN_RUNS runs, where a spread says nothing.
// ponytail: shown on Trends only; run verdicts keep the pipeline's fixed tolerance (compare.mjs) so both agree.
export function normalRange(values: Array<number>): { high: number; low: number } | undefined {
	const last = values.slice(-RANGE_RUNS).sort((a, b) => a - b);
	if (last.length < RANGE_MIN_RUNS) {
		return undefined;
	}
	const q1 = quantile(last, 0.25),
		q3 = quantile(last, 0.75);
	return { high: q3 + (q3 - q1), low: Math.max(0, q1 - (q3 - q1)) };
}

// The baseline's value for a series, when every shown run shares one scope/profile/account/env.
export function baselineValue({
	baselines,
	endpoint,
	metric,
	runs
}: TSeriesOf & { baselines: Array<TBaseline>; runs: Array<TRunIndexEntry> }):
	| (TBaseline & { value: number })
	| undefined {
	const keys = new Set(runs.map(entryKey));
	if (keys.size !== 1 || !isP95(metric)) {
		return undefined;
	}
	const b = baselines.find(x => resultKey(x) === [...keys][0]);
	if (!b) {
		return undefined;
	}
	const value =
		metric === 'screen'
			? Math.max(0, ...b.screens.map(s => s.p95))
			: b.endpoints.find(e => epKey(e) === endpoint)?.p95;
	return value === undefined ? undefined : { ...b, value };
}

// --- Regression alerts ---

const ALERT_RUNS = 20;
const ALERT_WINDOW = 2; // runs in a row, so one noisy run does not fire

const latestValue = (r: TAlertRule) => r.values.findLast(v => v !== null) ?? 0;

export function regressionRules(
	runs: Array<TRunIndexEntry>,
	baseline: TBaseline | undefined
): Array<TAlertRule> {
	const shown = newestFirst(runs).slice(0, ALERT_RUNS).reverse();
	const every = Math.ceil(shown.length / 8);
	const base = new Map(baseline?.endpoints.map(e => [epKey(e), e.p95]));
	const noBaseline = baseline
		? `Baseline #${baseline.buildNumber} has no such endpoint.`
		: 'No baseline yet.';
	const shared = {
		defaultWindow: ALERT_WINDOW,
		fmt: fmtMs,
		labels: shown.map(r => `#${r.buildNumber} · ${fmtWhen(r.startedAt)}`),
		latest: true,
		maxWindow: ALERT_RUNS,
		side: 'above',
		span: Math.max(1, shown.length - 1),
		step: 1,
		sub: 'p95 per run',
		ticks: shown.flatMap((r, at) => (at % every ? [] : [{ at, label: fmtDay(r.startedAt) }])),
		unit: 'ms',
		windowUnit: 'runs'
	} as const;
	return endpointNames(shown)
		.map((name): TAlertRule => {
			const p95 = base.get(name);
			return {
				...shared,
				defaultLimit: p95 && Math.round(p95 * (1 + P95_TOLERANCE)),
				fromBaseline: p95 !== undefined,
				id: `endpoint:${name}`,
				limitNote: p95
					? `${P95_TOLERANCE * 100}% above baseline #${baseline!.buildNumber} (${fmtMs(p95)}).`
					: noBaseline,
				name: name.replace('|', ' · '),
				values: shown.map(r => r.endpoints[name]?.p95 ?? null)
			};
		})
		.sort((a, b) => latestValue(b) - latestValue(a));
}

// --- Baselines ---

export const entryKey = (r: Pick<TRunIndexEntry, 'scope' | 'profile' | 'account' | 'env'>) =>
	resultKey(r);

const rowOrder = (row: TBaselineRow) =>
	[
		scopeLabel(row.scope),
		PROFILES.indexOf(row.profile),
		ACCOUNTS.indexOf(row.account),
		row.env
	] as const;

// Every baseline, plus a row for each scope/profile/account/env that has runs but no baseline yet.
export function baselineRows(
	baselines: Array<TBaseline>,
	runs: Array<TRunIndexEntry>
): Array<TBaselineRow> {
	const rows = new Map<string, TBaselineRow>(
		baselines.map(b => [
			resultKey(b),
			{
				account: b.account,
				baseline: b,
				env: b.env,
				key: resultKey(b),
				profile: b.profile,
				scope: b.scope
			}
		])
	);
	for (const r of runs) {
		const key = entryKey(r);
		if (!rows.has(key)) {
			rows.set(key, { account: r.account, env: r.env, key, profile: r.profile, scope: r.scope });
		}
	}
	return [...rows.values()].sort((a, b) => {
		const [sa, pa, aa, ea] = rowOrder(a),
			[sb, pb, ab, eb] = rowOrder(b);
		return sa.localeCompare(sb) || pa - pb || aa - ab || ea.localeCompare(eb);
	});
}

// Runs that can become this row's baseline: same scope + profile + account + env, not the current baseline, newest first.
export const baselineCandidates = (runs: Array<TRunIndexEntry>, row: TBaselineRow) =>
	newestFirst(runs.filter(r => entryKey(r) === row.key && r.buildId !== row.baseline?.buildId));

export function baselineSummary(b: TBaseline) {
	const slowest = b.endpoints.reduce<TBaseline['endpoints'][number] | undefined>(
		(a, e) => (!a || e.p95 > a.p95 ? e : a),
		undefined
	);
	return { screenP95: Math.max(0, ...b.screens.map(s => s.p95)), slowest };
}

// Why checkRun calls a run heavy, in the words the dialog shows.
export function heavyReasons(r: Pick<TStartRunRequest, 'profile' | 'rate' | 'vus'>) {
	return [
		r.profile === 'load' && 'The load profile is always heavy.',
		r.profile === 'rate' &&
			r.rate > FREE_RATE_MAX &&
			`${r.rate}/min is above the ${FREE_RATE_MAX}/min limit.`
	].filter((s): s is string => !!s);
}

// What Start run offers: the configured environments, else the ones the indexed runs ran in.
export function startEnvironments(
	configured: Array<string> | undefined,
	runs: Array<TRunIndexEntry>
): Array<string> {
	if (configured?.length) {
		return configured;
	}
	return [...new Set(runs.map(r => r.env).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

// Per environment or scope (keyOf): how many pipeline runs (builds) it has and when the newest one started.
export function runStats(
	runs: Array<TRunIndexEntry>,
	keyOf: (r: TRunIndexEntry) => string
): Map<string, { count: number; last: string }> {
	const builds = new Map<string, Map<number, string>>();
	for (const r of runs) {
		const byBuild = builds.get(keyOf(r)) ?? new Map<number, string>();
		byBuild.set(r.buildId, r.startedAt);
		builds.set(keyOf(r), byBuild);
	}
	return new Map(
		[...builds].map(([env, byBuild]) => [
			env,
			{ count: byBuild.size, last: [...byBuild.values()].sort().at(-1) ?? '' }
		])
	);
}

// Which YAML values start checked: the saved ones that are still listed, or all of them when none were saved.
export const defaultChecked = (saved: Array<string> | undefined, values: Array<string>) =>
	saved?.length ? values.filter(v => saved.includes(v)) : values;

// The settings' unsaved-change line: names a single change, counts several, undefined when nothing changed.
export function changeNote({
	current,
	pipeline,
	saved
}: {
	current: Array<string>;
	pipeline?: string;
	saved: Array<string>;
}): string | undefined {
	if (pipeline) {
		return `Switches the hub to ${pipeline}`;
	}
	const added = current.filter(e => !saved.includes(e));
	const removed = saved.filter(e => !current.includes(e));
	if (added.length + removed.length > 1) {
		return `${added.length + removed.length} changes not saved`;
	}
	if (added[0]) {
		return `${added[0]} will be offered`;
	}
	return removed[0] && `${removed[0]} will no longer be offered`;
}
