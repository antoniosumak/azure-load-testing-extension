import type { TBaseline, TLoadTestResult, TRunIndexEntry } from '../shared/contract.types.ts';
import { promote } from '../src/ado/map.ts';
import { regressionRules } from '../src/hub/logic.ts';
import {
	axisTop,
	findBreaches,
	fmtWindow,
	heldLevel,
	judge,
	lineSegments,
	runRules,
	sameSetting,
	settingOf,
	snapLimit
} from '../src/ui/alerts.ts';
import type { TAlertRule } from '../src/ui/alerts.types.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const series = (values: Array<number | null>, o: Partial<TAlertRule> = {}): TAlertRule => ({
	defaultWindow: 3,
	fmt: String,
	fromBaseline: false,
	id: 'x',
	labels: values.map((_, i) => `p${i}`),
	limitNote: '',
	maxWindow: values.length,
	name: 'x',
	side: 'above',
	span: values.length,
	step: 1,
	sub: '',
	ticks: [],
	unit: 'ms',
	values,
	windowUnit: 'runs',
	...o
});

test('a breach runs between the points where the line crosses the limit', () => {
	const [b, ...rest] = findBreaches(series([0, 200, 200, 200, 0]), { limit: 100, window: 3 });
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
	const fires = (values: Array<number>) =>
		findBreaches(series(values), { limit: 100, window: 3 }).map(b => b.fires);
	assert.deepEqual(fires([0, 9000, 9000, 0]), [false]);
	assert.deepEqual(fires([0, 101, 101, 101, 0]), [true]);
	assert.deepEqual(fires([200, 0, 200, 200, 200]), [false, true]);
});

test('a value on the limit is not a breach', () => {
	assert.deepEqual(findBreaches(series([100, 100, 100]), { limit: 100, window: 3 }), []);
	assert.deepEqual(findBreaches(series([0, 0, 0]), { limit: 0, window: 3 }), []);
});

test('missing data ends a breach, and the last point holds to the end of the axis', () => {
	const breaches = findBreaches(series([200, 200, null, 200, 200], { span: 4.5 }), {
		limit: 100,
		window: 3
	});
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
	const [b] = findBreaches(series([10, 2, 2, 2, 10], { side: 'below' }), { limit: 6, window: 3 });
	assert.deepEqual([b.from, b.to, b.fires], [0.5, 3.5, true]);
});

test('verdict: raising the limit turns breaches brief, then healthy; no limit is muted', () => {
	const rule = series([0, 300, 150, 150, 0, 300, 300, 300, 0]);
	assert.deepEqual(
		[100, 200, 400, undefined].map(limit => {
			const { brief, fires, state } = judge(rule, { limit, window: 3 });
			return [state, fires, brief];
		}),
		[
			['firing', 2, 0],
			['firing', 1, 1],
			['healthy', 0, 0],
			['muted', 0, 0]
		]
	);
	assert.equal(judge(series([0, 300, 0]), { limit: 100, window: 3 }).state, 'brief');
});

test('across runs only a breach that reaches the latest run needs attention', () => {
	const setting = { limit: 5, window: 2 };
	assert.equal(judge(series([1, 9, 9, 1], { latest: true }), setting).state, 'recovered');
	assert.equal(judge(series([1, 9, 9], { latest: true }), setting).state, 'firing');
});

test('a longer window turns breaches into brief spikes, a shorter one makes them fire', () => {
	const rule = series([0, 9, 0, 9, 9, 0, 9, 9, 9, 0], {
		defaultWindow: 30,
		step: 10,
		windowUnit: 's'
	});
	assert.deepEqual(
		[10, 20, 25, 30, 40].map(window => {
			const { breaches, brief, fires, state } = judge(rule, { limit: 5, window });
			return [fires, brief, state, breaches.map(b => b.fires)];
		}),
		[
			[3, 0, 'firing', [true, true, true]],
			[2, 1, 'firing', [false, true, true]],
			[1, 2, 'firing', [false, false, true]],
			[1, 2, 'firing', [false, false, true]],
			[0, 3, 'brief', [false, false, false]]
		]
	);
	assert.deepEqual([fmtWindow(rule, 30), fmtWindow(rule, 90)], ['30s', '1m 30s']);
});

test('across runs the window counts runs in a row', () => {
	const rule = series([1, 9, 1, 9, 9], { latest: true });
	assert.deepEqual(
		[1, 2, 3].map(window => {
			const { brief, fires, state } = judge(rule, { limit: 5, window });
			return [fmtWindow(rule, window), fires, brief, state];
		}),
		[
			['1 run', 2, 0, 'firing'],
			['2 runs', 1, 1, 'firing'],
			['3 runs', 0, 2, 'brief']
		]
	);
});

test('a changed window alone is a what-if, and changing it back is not', () => {
	const own = settingOf(series([1], { defaultLimit: 100 }));
	assert.equal(sameSetting({ limit: 100, window: 4 }, own), false);
	assert.equal(sameSetting({ limit: 90, window: 3 }, own), false);
	assert.equal(sameSetting({ limit: 100, window: 3 }, own), true);
});

test('a dragged limit stays on the chart and on a round step', () => {
	assert.equal(snapLimit(1234.6, 4000), 1230);
	assert.equal(snapLimit(-50, 4000), 0);
	assert.equal(snapLimit(9999, 4000), 4000);
	assert.equal(snapLimit(1.2345, 8), 1.23);
	const rule = series([900], { defaultLimit: 500 });
	assert.equal(axisTop(rule, 1000), 1000);
	assert.equal(axisTop(rule, 3000), 4000);
});

const rate: TLoadTestResult = JSON.parse(
	readFileSync(new URL('./fixtures/dashboard.rate.admin.json', import.meta.url), 'utf8')
);

test('without a baseline run rules take the strictest k6 limit, and defaults where k6 has none', () => {
	const watchedRun: TLoadTestResult = {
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
	};
	const rules = runRules(watchedRun, undefined);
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
	assert.deepEqual(
		[rules[0], rules[5]].map(r => [r.step, r.defaultWindow, r.maxWindow, r.windowUnit]),
		[
			[10, 30, 30, 's'],
			[60, 120, 120, 's']
		]
	);
	assert.deepEqual(runRules(rate, undefined), []);
});

test('throughput skips the sliver of a bucket left when k6 stops just past a step', () => {
	const cutShort: TLoadTestResult = {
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
	};
	const [, , , , rps] = runRules(cutShort, undefined);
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
	assert.equal(judge(rules[0], settingOf(rules[0])).state, 'firing');
});

test('the held level is the most extreme one that lasted the whole window', () => {
	assert.equal(heldLevel(series([1, 9, 1, 5, 6, 7, 1])), 5);
	assert.equal(heldLevel(series([9, 1, 9, 5, 4, 3, 9], { side: 'below' })), 5);
	assert.equal(heldLevel(series([4, null, 9, 9, null])), 9);
	assert.equal(heldLevel(series([null])), undefined);
});

const watched = (o: { cpu: number; failed: number; p95: number; requests: number }) => ({
	...rate,
	meta: { ...rate.meta, durationS: 60 },
	server: [
		{
			agent: false,
			kind: 'App Service plan',
			metrics: [{ avg: o.cpu, name: 'CPU', peak: o.cpu, points: [o.cpu, o.cpu] }],
			name: 'plan'
		}
	],
	thresholds: [{ condition: 'p(95)<9000', metric: 'http_req_duration', ok: true }],
	timeline: {
		failed: Array.from({ length: 6 }, () => o.failed),
		p50: Array.from({ length: 6 }, () => o.p95 / 4),
		p90: Array.from({ length: 6 }, () => o.p95 / 2),
		p95: Array.from({ length: 6 }, () => o.p95),
		requests: Array.from({ length: 6 }, () => o.requests),
		stepS: 10,
		vus: Array.from({ length: 6 }, () => 1)
	}
});
const promoted = (result: TLoadTestResult) =>
	promote({
		build: {
			buildNumber: '20261210.1',
			definitionId: 1,
			heavy: false,
			id: 1,
			requestedBy: '',
			startedAt: '',
			status: 'completed',
			webUrl: ''
		},
		existing: undefined,
		result,
		setAt: '',
		setBy: 'Antonio Šumak'
	});
const states = (rules: Array<TAlertRule>) => rules.map(r => judge(r, settingOf(r)).state);

test('setting a baseline sets the threshold of every run metric, over the k6 limits', () => {
	const good = watched({ cpu: 40, failed: 2, p95: 400, requests: 100 });
	const baseline = promoted(good);
	const own = runRules(good, baseline);
	assert.deepEqual(
		own.map(r => [r.id, r.defaultLimit]),
		[
			['p95', 500],
			['p90', 250],
			['p50', 125],
			['failed', 3],
			['rps', 7.5],
			['server:plan:CPU', 50]
		]
	);
	assert.ok(own.every(r => r.fromBaseline && r.limitNote.includes('#20261210.1')));
	assert.deepEqual(new Set(states(own)), new Set(['healthy']));
	const worse = watched({ cpu: 60, failed: 3, p95: 600, requests: 70 });
	assert.deepEqual(new Set(states(runRules(worse, baseline))), new Set(['firing']));
	assert.deepEqual(new Set(states(runRules(worse, promoted(worse)))), new Set(['healthy']));
});

test('a server threshold stays at saturation, however busy the baseline was', () => {
	const busy = watched({ cpu: 85, failed: 0, p95: 400, requests: 100 });
	assert.equal(runRules(busy, promoted(busy)).at(-1)?.defaultLimit, 90);
});

test('a baseline without metric levels leaves the k6 limits and defaults', () => {
	const good = watched({ cpu: 40, failed: 0, p95: 400, requests: 100 });
	const old: TBaseline = { ...promoted(good), levels: undefined };
	assert.deepEqual(runRules(good, old), runRules(good, undefined));
	assert.equal(runRules(good, old)[0].defaultLimit, 9000);
});
