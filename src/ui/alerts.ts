import { FAIL_TOLERANCE_PT } from '../../shared/contract.ts';
import type { TLoadTestResult } from '../../shared/contract.types.ts';
import type {
	TAlertRule,
	TAlertState,
	TAlertVerdict,
	TBreach,
	TLimitSide
} from './alerts.types.ts';
import { SATURATED, fmtMs, fmtPct, fmtTickTime, niceCeil, timeTicks } from './format.ts';

const K6_WINDOW = 3; // timeline buckets
const SERVER_WINDOW = 2; // 1-minute averages

// Every stretch past the limit. Its edges are where the drawn line crosses the limit, but only whole points count
// towards the window, so a steep single-point spike cannot fire by looking wide.
export function findBreaches(
	{ side, span, values, window }: Pick<TAlertRule, 'side' | 'span' | 'values' | 'window'>,
	limit: number
): Array<TBreach> {
	const past = (v: number | null | undefined) =>
		v !== null && v !== undefined && (side === 'above' ? v > limit : v < limit);
	const crossing = (i: number) => {
		const a = values[i] ?? null,
			b = values[i + 1] ?? null;
		return a === null || b === null ? undefined : i + (limit - a) / (b - a);
	};
	const breaches: Array<TBreach> = [];
	let i = 0;
	while (i < values.length) {
		if (!past(values[i])) {
			i++;
			continue;
		}
		const first = i;
		while (past(values[i + 1])) {
			i++;
		}
		const last = i++;
		const from = Math.min(span, crossing(first - 1) ?? first);
		const end = crossing(last);
		const to = Math.min(span, end ?? last + 1);
		const inside = values
			.slice(first, last + 1)
			.flatMap((v, k): Array<[number, number]> =>
				v === null ? [] : [[Math.min(span, first + k), v]]
			);
		const held: Array<[number, number]> = end === undefined ? [[to, inside.at(-1)![1]]] : [];
		breaches.push({
			fires: last - first + 1 >= window,
			first,
			from,
			last,
			to,
			zone: [[from, limit], ...inside, ...held, [to, limit]]
		});
	}
	return breaches;
}

// The line in pieces, split where data is missing; a piece holds its last value for one more point.
export function lineSegments({
	span,
	values
}: Pick<TAlertRule, 'span' | 'values'>): Array<Array<[number, number]>> {
	const segments: Array<Array<[number, number]>> = [];
	values.forEach((v, i) => {
		if (v === null) {
			return;
		}
		if (i === 0 || values[i - 1] === null) {
			segments.push([]);
		}
		segments.at(-1)!.push([Math.min(span, i), v]);
		if ((values[i + 1] ?? null) === null) {
			segments.at(-1)!.push([Math.min(span, i + 1), v]);
		}
	});
	return segments;
}

export function judge(rule: TAlertRule, limit: number | undefined): TAlertVerdict {
	if (limit === undefined) {
		return { breaches: [], brief: 0, fires: 0, state: 'muted' };
	}
	const breaches = findBreaches(rule, limit);
	const firing = breaches.filter(b => b.fires);
	const open = rule.latest ? firing.filter(b => b.last === rule.values.length - 1) : firing;
	let state: TAlertState = 'healthy';
	if (open.length) {
		state = 'firing';
	} else if (firing.length) {
		state = 'recovered';
	} else if (breaches.length) {
		state = 'brief';
	}
	return { breaches, brief: breaches.length - firing.length, fires: firing.length, state };
}

const K6_CONDITION = /^([a-z]+(?:\(\d+\))?)\s*([<>])=?\s*(\d+(?:\.\d+)?)$/;

// The strictest k6 threshold on all requests for one statistic.
function k6Limit(
	result: TLoadTestResult,
	{ metric, side, stats }: { metric: string; side: TLimitSide; stats: Array<string> }
) {
	const sign = side === 'above' ? 1 : -1;
	return (result.thresholds ?? [])
		.filter(t => t.metric === metric)
		.flatMap(t => {
			const [, stat, op, value] = K6_CONDITION.exec(t.condition.trim()) ?? [];
			return stat && stats.includes(stat) && op === (side === 'above' ? '<' : '>')
				? [
						{
							note: `k6 threshold ${t.condition}, checked over the whole run: ${t.ok ? 'passed' : 'failed'}.`,
							value: Number.parseFloat(value)
						}
					]
				: [];
		})
		.sort((a, b) => sign * (a.value - b.value))[0];
}

const NO_LIMIT = 'The k6 test declares no limit for this metric.';
const fmtShare = (v: number) => `${Number(v.toFixed(2))}%`;
const fmtRate = (v: number) => `${Number(v.toFixed(2))} req/s`;

// What one run is watched for: the k6 timeline against the test's own limits, and each server metric against saturation.
export function runRules(result: TLoadTestResult): Array<TAlertRule> {
	const { durationS } = result.meta;
	const axisOf = (stepS: number, points: number) => ({
		labels: Array.from({ length: points }, (_, i) =>
			i ? `${fmtTickTime(i * stepS)} into the run` : 'Start of the run'
		),
		span: Math.max(1, durationS / stepS),
		ticks: timeTicks(durationS).map(t => ({ at: t / stepS, label: fmtTickTime(t) }))
	});
	const rules: Array<TAlertRule> = [];
	const t = result.timeline;
	if (t) {
		const shared = {
			...axisOf(t.stepS, t.requests.length),
			sub: 'All requests',
			window: K6_WINDOW,
			windowLabel: fmtTickTime(K6_WINDOW * t.stepS)
		};
		const latency = (
			[
				['p95', t.p95, ['p(95)']],
				['p90', t.p90, ['p(90)']],
				['p50', t.p50, ['med', 'p(50)']]
			] as const
		).map(([id, values, stats]): TAlertRule => {
			const limit = k6Limit(result, {
				metric: 'http_req_duration',
				side: 'above',
				stats: [...stats]
			});
			return {
				...shared,
				defaultLimit: limit?.value,
				fmt: fmtMs,
				id,
				limitNote: limit?.note ?? NO_LIMIT,
				name: `${id} response time`,
				side: 'above',
				unit: 'ms',
				values
			};
		});
		const failed = k6Limit(result, { metric: 'http_req_failed', side: 'above', stats: ['rate'] });
		const rate = k6Limit(result, { metric: 'http_reqs', side: 'below', stats: ['rate'] });
		rules.push(
			...latency,
			{
				...shared,
				defaultLimit: failed ? Number((failed.value * 100).toFixed(4)) : FAIL_TOLERANCE_PT,
				fmt: fmtShare,
				id: 'failed',
				limitNote: failed?.note ?? `Default: more than ${fmtPct(FAIL_TOLERANCE_PT)} failing.`,
				name: 'Failed requests',
				side: 'above',
				unit: '%',
				values: t.requests.map((n, i) => (n ? Math.min(100, (t.failed[i] / n) * 100) : null))
			},
			{
				...shared,
				defaultLimit: rate?.value,
				fmt: fmtRate,
				id: 'rps',
				limitNote: rate?.note ?? NO_LIMIT,
				name: 'Throughput',
				side: 'below',
				unit: 'req/s',
				// The run's end cuts the last bucket short; a sliver of one says nothing about the rate.
				values: t.requests.map((n, i) => {
					const seconds = Math.min(t.stepS, durationS - i * t.stepS);
					return seconds < t.stepS / 2 ? null : n / seconds;
				})
			}
		);
	}
	for (const r of result.server ?? []) {
		for (const m of r.metrics) {
			rules.push({
				...axisOf(60, m.points.length),
				defaultLimit: SATURATED,
				fmt: fmtShare,
				id: `server:${r.name}:${m.name}`,
				limitNote: `Default: saturated above ${SATURATED}%.`,
				max: 100,
				name: r.agent ? 'k6 agent CPU' : `${r.name} ${m.name}`,
				side: 'above',
				sub: r.agent ? 'Pipeline agent' : r.kind,
				unit: '%',
				values: m.points,
				window: SERVER_WINDOW,
				windowLabel: fmtTickTime(SERVER_WINDOW * 60)
			});
		}
	}
	return rules.filter(rule => rule.values.some(v => v !== null));
}

export const Y_INTERVALS = 4;

// The chart's y maximum: room for the data and the saved limit, and for a typed limit that is higher still.
export function axisTop(
	rule: TAlertRule,
	{ limit, saved }: { limit: number | undefined; saved: number | undefined }
): number {
	const data = rule.values.filter(v => v !== null);
	const top = rule.max ?? niceCeil(Math.max(saved ?? 0, ...data) * 1.05, Y_INTERVALS);
	return limit !== undefined && limit > top ? niceCeil(limit * 1.05, Y_INTERVALS) : top;
}

const stepOf = (top: number) => 10 ** (Math.floor(Math.log10(top)) - 2);

// A dragged limit kept on the chart and on a readable step.
export function snapLimit(value: number, top: number): number {
	const step = stepOf(top);
	return Number((Math.round(Math.max(0, Math.min(top, value)) / step) * step).toPrecision(6));
}

export const nudgeLimit = (value: number, { steps, top }: { steps: number; top: number }) =>
	snapLimit(value + steps * stepOf(top), top);

// Where a what-if starts on a metric without a limit: near enough to the data to show something to drag.
export function startingLimit(rule: TAlertRule): number {
	const top = axisTop(rule, { limit: undefined, saved: undefined });
	const peak = Math.max(...rule.values.filter(v => v !== null));
	return snapLimit(peak * (rule.side === 'above' ? 0.9 : 0.5), top);
}
