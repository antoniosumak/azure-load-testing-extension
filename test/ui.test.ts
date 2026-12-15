import { screenP95, slowest } from '../shared/contract.ts';
import type { TLoadTestResult } from '../shared/contract.types.ts';
import {
	barScale,
	endpointRows,
	endpointsOfScreen,
	fmtDelta,
	fmtDeltaPct,
	fmtMs,
	splitMetric,
	fmtTick,
	resultLabel,
	scaleOf,
	screenRows,
	shortName,
	sortResults
} from '../src/ui/format.ts';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const load = (f: string): TLoadTestResult =>
	JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const rate = load('dashboard.rate.admin.json');
const smoke = load('dashboard.smoke.admin.json');

test('ms format: whole ms under a second, then seconds with 2/1/0 decimals', () => {
	assert.equal(fmtMs(552.5), '553 ms');
	assert.equal(fmtMs(999.4), '999 ms');
	assert.equal(fmtMs(4929.3), '4.93 s');
	assert.equal(fmtMs(36_040), '36.0 s');
	assert.equal(fmtMs(123_456), '123 s');
});

test('delta is signed, - without a baseline', () => {
	assert.equal(fmtDelta(36_000, 900), '+35.1 s');
	assert.equal(fmtDelta(500, 620), '−120 ms');
	assert.equal(fmtDelta(553, 553.2), '0 ms');
	assert.equal(fmtDelta(553, undefined), '-');
});

test('bar scale covers the max with round ticks', () => {
	assert.deepEqual(barScale(1172.3), { max: 1200, ticks: [0, 400, 800, 1200] });
	assert.deepEqual(barScale(36_000).ticks, [0, 10_000, 20_000, 30_000, 40_000]);
	assert.equal(barScale(6100).max, 8000);
	assert.equal(barScale(0).max, 1);
	assert.equal(fmtTick(400, 1200), '0.4 s');
	assert.equal(fmtTick(200, 600), '200 ms');
});

test('Dec 11 rate run: totals, screen p95, slowest first, Orders', () => {
	assert.equal(rate.totals.requests, 3740);
	assert.equal(rate.totals.failed, 0);
	assert.equal(fmtMs(screenP95(rate)), '4.93 s');
	assert.equal(slowest(rate)?.name, 'GET releaseNote');
	const rows = endpointRows(rate.endpoints, undefined);
	assert.equal(rows.length, rate.endpoints.length);
	assert.equal(rows[0].item.name, 'GET releaseNote');
	assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].item.p95 >= r.item.p95));
	const up = rows.find(r => r.item.name === 'POST Orders')!;
	assert.equal(fmtMs(up.item.p95), '553 ms');
	assert.equal(shortName(up.item), 'Orders');
	assert.ok(rows.every(r => r.status === 'new'));
	assert.equal(scaleOf(rows).max, 1200);
});

test('rows match baseline rows by epKey and take rowStatus', () => {
	const base = rate.endpoints.map(e => {
		if (e.name === 'POST Orders') {
			return { ...e, p95: 300 };
		}
		if (e.name === 'GET KeyDates') {
			return { ...e, failPct: 0 };
		}
		return e;
	});
	const run = rate.endpoints.map(e => (e.name === 'GET KeyDates' ? { ...e, failPct: 5 } : e));
	const rows = endpointRows(run, base);
	const status = (n: string) => rows.find(r => r.item.name === n)!.status;
	assert.equal(status('POST Orders'), 'regressed');
	assert.equal(status('GET KeyDates'), 'failing');
	assert.equal(status('GET releaseNote'), 'ok');
	assert.equal(rows.find(r => r.item.name === 'POST Orders')!.base!.p95, 300);
});

test('screens: sorted by p95, drill-down filters endpoints by screen', () => {
	const multi: TLoadTestResult = {
		...rate,
		endpoints: [
			{ ...rate.endpoints[0], screen: 'Dashboard' },
			{ ...rate.endpoints[1], screen: 'Matrix quoter' },
			{ ...rate.endpoints[2], screen: 'Dashboard' }
		],
		screens: [
			{ count: 2, failPct: 0, name: 'Dashboard', p50: 1, p95: 1900 },
			{ count: 2, failPct: 0, name: 'Matrix quoter', p50: 1, p95: 6100 }
		]
	};
	const rows = screenRows(multi.screens, [
		{ count: 1, failPct: 0, name: 'Dashboard', p50: 1, p95: 1000 }
	]);
	assert.deepEqual(
		rows.map(r => [r.item.name, r.status]),
		[
			['Matrix quoter', 'new'],
			['Dashboard', 'regressed']
		]
	);
	assert.deepEqual(
		endpointsOfScreen(multi, 'Dashboard').map(e => e.name),
		['GET releaseNote', 'GET KeyDates']
	);
});

test('picker: account first, then profile order; labels lead with role', () => {
	const agent: TLoadTestResult = {
		...rate,
		meta: { ...rate.meta, account: 'agent', role: 'Agent' }
	};
	assert.deepEqual(
		sortResults([agent, rate, smoke]).map(r => resultLabel(r, { withScope: false })),
		['Administrator · smoke', 'Administrator · rate 12/min', 'Agent · rate 12/min']
	);
	assert.equal(resultLabel(rate, { withScope: true }), 'Administrator · Dashboard · rate 12/min');
});

test('delta percent and k6 metric names', () => {
	assert.equal(fmtDeltaPct(2310, 1840), '+26%');
	assert.equal(fmtDeltaPct(1830, 1840), '−1%');
	assert.equal(fmtDeltaPct(1840, 1840), '0%');
	assert.equal(fmtDeltaPct(5, undefined), undefined);
	assert.deepEqual(splitMetric('http_req_duration{name:POST Orders}'), {
		metric: 'http_req_duration',
		tag: 'POST Orders'
	});
	assert.deepEqual(splitMetric('http_req_failed'), { metric: 'http_req_failed' });
});
