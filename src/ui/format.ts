import { PROFILES, epKey, rowStatus, scopeLabel } from '../../shared/contract.ts';
import type {
	TEndpointMetrics,
	TLoadTestResult,
	TScreenMetrics
} from '../../shared/contract.types.ts';
import type { TRow } from './format.types.ts';

export function fmtMs(ms: number): string {
	if (ms < 999.5) {
		return `${Math.round(ms)} ms`;
	}
	const s = ms / 1000;
	if (s < 10) {
		return `${s.toFixed(2)} s`;
	}
	if (s < 100) {
		return `${s.toFixed(1)} s`;
	}
	return `${s.toFixed(0)} s`;
}

export function fmtDelta(run: number, base: number | undefined): string {
	if (base === undefined) {
		return '-';
	}
	const d = run - base;
	if (Math.round(Math.abs(d)) === 0) {
		return '0 ms';
	}
	return `${d > 0 ? '+' : '−'}${fmtMs(Math.abs(d))}`;
}

// Relative change, for the Δ column next to the ms delta: "+8%", "−12%", "0%".
export function fmtDeltaPct(run: number, base: number | undefined): string | undefined {
	if (!base) {
		return undefined;
	}
	const pct = Math.round(((run - base) / base) * 100);
	if (pct === 0) {
		return '0%';
	}
	return `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`;
}

export const fmtRps = (rps: number) => `${rps < 10 ? rps.toFixed(1) : Math.round(rps)} req/s`;

// "http_req_duration{name:POST Orders}" -> { metric: "http_req_duration", tag: "POST Orders" }.
export function splitMetric(metric: string): { metric: string; tag?: string } {
	const m = /^([^{]+)\{[^:]+:(.+)\}$/.exec(metric);
	return m ? { metric: m[1], tag: m[2] } : { metric };
}

export const fmtPct = (pct: number) => `${pct.toFixed(1)}%`;
export const fmtCount = (n: number) => n.toLocaleString('en-US');
export const fmtWhen = (iso: string) =>
	new Date(iso).toLocaleString('en-US', {
		day: 'numeric',
		hour: '2-digit',
		hourCycle: 'h23',
		minute: '2-digit',
		month: 'short'
	});

// One shared axis for every bar in a table: 3-4 round ticks that cover the largest p95 or baseline.
export function barScale(maxMs: number) {
	if (maxMs <= 0) {
		return { max: 1, ticks: [0] };
	}
	const raw = maxMs / 4;
	const mag = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 1.5, 2, 2.5, 4, 5, 10].map(m => m * mag).find(s => s >= raw)!;
	const max = Math.ceil(maxMs / step) * step;
	return { max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) };
}

export function fmtTick(ms: number, axisMax: number): string {
	if (ms === 0) {
		return '0';
	}
	if (axisMax < 1000) {
		return `${Math.round(ms)} ms`;
	}
	return `${+(ms / 1000).toFixed(2)} s`;
}

export const shortName = (e: Pick<TEndpointMetrics, 'name' | 'method'>) =>
	e.name.startsWith(`${e.method} `) ? e.name.slice(e.method.length + 1) : e.name;

export function endpointRows(
	endpoints: Array<TEndpointMetrics>,
	baseline: Array<TEndpointMetrics> | undefined
): Array<TRow<TEndpointMetrics>> {
	const base = new Map(baseline?.map(e => [epKey(e), e]));
	return endpoints
		.map(item => {
			const b = base.get(epKey(item));
			return { base: b, item, status: rowStatus(item, b) };
		})
		.sort((a, b) => b.item.p95 - a.item.p95);
}

export function screenRows(
	screens: Array<TScreenMetrics>,
	baseline: Array<TScreenMetrics> | undefined
): Array<TRow<TScreenMetrics>> {
	const base = new Map(baseline?.map(s => [s.name, s]));
	return screens
		.map(item => {
			const b = base.get(item.name);
			return { base: b, item, status: rowStatus(item, b) };
		})
		.sort((a, b) => b.item.p95 - a.item.p95);
}

export const endpointsOfScreen = (r: TLoadTestResult, screen: string) =>
	r.endpoints.filter(e => e.screen === screen);

export const scaleOf = (rows: Array<TRow<{ p95: number }>>) =>
	barScale(Math.max(0, ...rows.flatMap(r => [r.item.p95, r.base?.p95 ?? 0])));

export function profileLabel(m: TLoadTestResult['meta']): string {
	const p = m.params;
	if (p.rate) {
		return `${m.profile} ${p.rate}/min`;
	}
	if (p.vus) {
		return `${m.profile} ${p.vus} VUs`;
	}
	return m.profile;
}

// The picker leads with the account: it is the switch people reach for first.
export const resultLabel = (
	r: TLoadTestResult,
	{ withEnv = false, withScope }: { withEnv?: boolean; withScope: boolean }
) =>
	[
		r.meta.role,
		withScope ? scopeLabel(r.meta.scope) : undefined,
		profileLabel(r.meta),
		withEnv ? r.meta.env : undefined
	]
		.filter(Boolean)
		.join(' · ');

export const sortResults = (rs: Array<TLoadTestResult>) =>
	[...rs].sort(
		(a, b) =>
			a.meta.account.localeCompare(b.meta.account) ||
			a.meta.scope.localeCompare(b.meta.scope) ||
			PROFILES.indexOf(a.meta.profile) - PROFILES.indexOf(b.meta.profile) ||
			a.meta.env.localeCompare(b.meta.env)
	);
