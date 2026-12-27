import type { TBaseline, TLoadTestResult, TRunIndexEntry } from '../shared/contract.types.ts';
import { regressionRules } from '../src/hub/logic.ts';
import {
	axisTop,
	findBreaches,
	judge,
	lineSegments,
	runRules,
	snapLimit
} from '../src/ui/alerts.ts';
import type { TAlertRule } from '../src/ui/alerts.types.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const series = (values: Array<number | null>, o: Partial<TAlertRule> = {}): TAlertRule => ({
	fmt: String,
	id: 'x',
	labels: values.map((_, i) => `p${i}`),
	limitNote: '',
	name: 'x',
	side: 'above',
	span: values.length,
	sub: '',
	ticks: [],
	unit: 'ms',
	values,
	window: 3,
	windowLabel: '30s',
	...o
});

test('a breach runs between the points where the line crosses the limit', () => {
	const [b, ...rest] = findBreaches(series([0, 200, 200, 200, 0]), 100);
	assert.equal(rest.length, 0);
	assert.deepEqual(
		{ fires: b.fires, first: b.first, from: b.from, last: b.last, to: b.to },
		{ fires: true, first: 1, from: 0.5, last: 3, to: 3.5 }
	);
	assert.deepEqual(b.zone, [
		[0.5, 100],
		[1, 200],
		[2, 200],
		[3, 200],
		[3.5, 100]
	]);
});

test('the window counts whole points: one short is a brief spike, exactly the window fires', () => {
	const fires = (values: Array<number>) => findBreaches(series(values), 100).map(b => b.fires);
	assert.deepEqual(fires([0, 9000, 9000, 0]), [false]);
	assert.deepEqual(fires([0, 101, 101, 101, 0]), [true]);
	assert.deepEqual(fires([200, 0, 200, 200, 200]), [false, true]);
});

test('a value on the limit is not a breach', () => {
	assert.deepEqual(findBreaches(series([100, 100, 100]), 100), []);
	assert.deepEqual(findBreaches(series([0, 0, 0]), 0), []);
});

test('missing data ends a breach, and the last point holds to the end of the axis', () => {
	const breaches = findBreaches(series([200, 200, null, 200, 200], { span: 4.5 }), 100);
	assert.deepEqual(
		breaches.map(b => [b.from, b.to, b.fires]),
		[
			[0, 2, false],
			[3, 4.5, false]
		]
	);
	assert.deepEqual(breaches[1].zone.at(-2), [4.5, 200]);
	assert.deepEqual(lineSegments(series([1, null, 3, 4], { span: 3.5 })), [
		[
			[0, 1],
			[1, 1]
		],
		[
			[2, 3],
			[3, 4],
			[3.5, 4]
		]
	]);
});

test('a floor such as throughput breaches below its limit', () => {
	const [b] = findBreaches(series([10, 2, 2, 2, 10], { side: 'below' }), 6);
	assert.deepEqual([b.from, b.to, b.fires], [0.5, 3.5, true]);
});

test('verdict: raising the limit turns breaches brief, then healthy; no limit is muted', () => {
	const rule = series([0, 300, 150, 150, 0, 300, 300, 300, 0]);
	assert.deepEqual(
		[100, 200, 400, undefined].map(limit => {
			const { brief, fires, state } = judge(rule, limit);
			return [state, fires, brief];
		}),
		[
			['firing', 2, 0],
			['firing', 1, 1],
			['healthy', 0, 0],
			['muted', 0, 0]
		]
	);
	assert.equal(judge(series([0, 300, 0]), 100).state, 'brief');
});

test('across runs only a breach that reaches the latest run needs attention', () => {
	const over = { latest: true, window: 2 };
	assert.equal(judge(series([1, 9, 9, 1], over), 5).state, 'recovered');
	assert.equal(judge(series([1, 9, 9], over), 5).state, 'firing');
});

test('a dragged limit stays on the chart and on a round step', () => {
	assert.equal(snapLimit(1234.6, 4000), 1230);
	assert.equal(snapLimit(-50, 4000), 0);
	assert.equal(snapLimit(9999, 4000), 4000);
	assert.equal(snapLimit(1.2345, 8), 1.23);
	const rule = series([900]);
	assert.equal(axisTop(rule, { limit: 1000, saved: 500 }), 1000);
	assert.equal(axisTop(rule, { limit: 3000, saved: 500 }), 4000);
});

const rate: TLoadTestResult = JSON.parse(
	readFileSync(new URL('./fixtures/dashboard.rate.admin.json', import.meta.url), 'utf8')
);

test('run rules take the strictest k6 limit, and defaults where k6 has none', () => {
	const rules = runRules({
		...rate,
		meta: { ...rate.meta, durationS: 25 },
		server: [
			{
				agent: false,
				kind: 'App Service plan',
				metrics: [
					{ avg: 50, name: 'CPU', peak: 95, points: [50, 95] },
					{ avg: 0, name: 'Memory', peak: 0, points: [] }
				],
				name: 'plan'
			}
		],
		thresholds: [
			{ condition: 'p(95)<2000', metric: 'http_req_duration', ok: true },
			{ condition: 'p(95) < 1500', metric: 'http_req_duration', ok: false },
			{ condition: 'p(95)<10', metric: 'http_req_duration{name:POST Orders}', ok: false },
			{ condition: 'rate<0.05', metric: 'http_req_failed', ok: true },
			{ condition: 'rate>5', metric: 'http_reqs', ok: true }
		],
		timeline: {
			failed: [0, 5, 0],
			p50: [100, 200, null],
			p90: [100, 200, null],
			p95: [100, 200, null],
			requests: [100, 50, 0],
			stepS: 10,
			vus: [1, 1, 1]
		}
	});
	assert.deepEqual(
		rules.map(r => [r.id, r.defaultLimit, r.side]),
		[
			['p95', 1500, 'above'],
			['p90', undefined, 'above'],
			['p50', undefined, 'above'],
			['failed', 5, 'above'],
			['rps', 5, 'below'],
			['server:plan:CPU', 90, 'above']
		]
	);
	assert.match(rules[0].limitNote, /failed/);
	assert.deepEqual(rules[3].values, [0, 10, null]);
	assert.deepEqual(rules[4].values, [10, 5, 0]);
	assert.equal(rules[0].span, 2.5);
	assert.deepEqual(runRules(rate), []);
});

test('throughput skips the sliver of a bucket left when k6 stops just past a step', () => {
	const [, , , , rps] = runRules({
		...rate,
		meta: { ...rate.meta, durationS: 20 },
		timeline: {
			failed: [0, 0, 0],
			p50: [1, 1, 1],
			p90: [1, 1, 1],
			p95: [1, 1, 1],
			requests: [80, 90, 1],
			stepS: 10,
			vus: [1, 1, 1]
		}
	});
	assert.deepEqual(rps.values, [8, 9, null]);
});

const run = (buildId: number, p95: number): TRunIndexEntry => ({
	account: 'admin',
	buildId,
	buildNumber: String(buildId),
	endpoints: {
		'GET a': { failPct: 0, p95 },
		...(buildId > 1 && { 'GET b': { failPct: 0, p95: 5 } })
	},
	env: 'uat',
	failPct: 0,
	heavy: false,
	id: String(buildId),
	profile: 'rate',
	requestedBy: '',
	requests: 1,
	scope: 'screen:x',
	screenP95: 0,
	startedAt: `2026-12-0${buildId}T10:00:00Z`,
	status: 'ok'
});

test('regression rules put each endpoint against 25% over its baseline, oldest run first', () => {
	const baseline: TBaseline = {
		account: 'admin',
		buildId: 1,
		buildNumber: '1',
		endpoints: [{ count: 1, failPct: 0, method: 'GET', name: 'GET a', p50: 1, p95: 100 }],
		env: 'uat',
		history: [],
		id: 'b',
		profile: 'rate',
		scope: 'screen:x',
		screens: [],
		setAt: '',
		setBy: ''
	};
	const rules = regressionRules([run(3, 140), run(1, 100), run(2, 130)], baseline);
	assert.deepEqual(
		rules.map(r => [r.name, r.defaultLimit, r.values]),
		[
			['GET a', 125, [100, 130, 140]],
			['GET b', undefined, [null, 5, 5]]
		]
	);
	assert.equal(judge(rules[0], rules[0].defaultLimit).state, 'firing');
});
