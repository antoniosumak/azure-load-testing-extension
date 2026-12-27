import { useState } from 'react';

import type { TLoadTestResult, TServerResource } from '../../shared/contract.types.ts';
import { SATURATED, fmtMs, fmtRps, fmtTickTime, niceCeil, timeTicks } from './format.ts';
import type { TChartProps, TSeries, TSeriesTone, TTimeAxis } from './MetricsTab.types.ts';

const SETUP_URL = 'https://marketplace.visualstudio.com/items?itemName=Antonioumak.k6-load-tests';
const PANEL = 'border-line flex min-w-0 flex-col gap-3 rounded-[4px] border p-4';
const VIEW_W = 1000; // svg x units; the plot stretches to its box
const STROKE = {
	accent: 'stroke-accent',
	risk: 'stroke-risk',
	series: 'stroke-series'
} satisfies Record<TSeriesTone, string>;
const FILL = {
	accent: 'fill-accent',
	risk: 'fill-risk',
	series: 'fill-series'
} satisfies Record<TSeriesTone, string>;
const BG = {
	accent: 'bg-accent',
	risk: 'bg-risk',
	series: 'bg-series'
} satisfies Record<TSeriesTone, string>;
const fmtAt = (s: number) =>
	`${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, '0')}s`;
const fmtPct0 = (v: number) => `${Math.round(v)}%`;
const fmtNum = (v: number) => String(Math.round(v * 10) / 10);
const fmtAxisMs = (ms: number) => (ms >= 1000 ? `${ms / 1000} s` : `${ms} ms`);

const valueAt = (s: TSeries, t: number) =>
	s.values[Math.min(s.values.length - 1, Math.max(0, Math.floor(t / s.stepS)))] ?? null;

// A run's client (k6 timeline) and server (Azure Monitor, agent CPU) charts on one time axis.
export function MetricsTab({ result }: { result: TLoadTestResult }) {
	const [at, setAt] = useState<number>();
	const { durationS, env } = result.meta;
	const axis: TTimeAxis = { at, durationS, setAt, ticks: timeTicks(durationS) };
	const agent = result.server?.find(r => r.agent);
	const resources = result.server?.filter(r => !r.agent) ?? [];
	return (
		<div className="flex flex-col gap-4">
			<SectionHead
				legend={
					result.timeline &&
					(at === undefined
						? 'Hover any chart to read every chart at that moment'
						: `Hovering at ${fmtAt(at)}: every chart shows its value at that moment`)
				}
				note={result.timeline ? `k6 · ${result.timeline.stepS}-second buckets` : 'k6'}
				title="Client"
			/>
			{result.timeline ? (
				<>
					<LatencyChart axis={axis} result={result} />
					<div className="grid grid-cols-4 gap-4">
						<ClientCharts axis={axis} result={result} />
						{agent && <ResourceChart axis={axis} resource={agent} />}
					</div>
				</>
			) : (
				<div className="grid grid-cols-4 gap-4">
					<TimelineEmpty wide={!agent} />
					{agent && <ResourceChart axis={axis} resource={agent} />}
				</div>
			)}
			<SectionHead
				legend={resources.length ? `Dashed line: saturated at ${SATURATED}%` : undefined}
				note={`${env} · Azure Monitor${resources.length ? ', 1-minute averages (a point covers the minute after it)' : ''}`}
				title="Server"
			/>
			{resources.length ? (
				<div className="grid grid-cols-2 gap-4">
					{resources.map(r => (
						<ResourceChart axis={axis} key={r.name} resource={r} />
					))}
				</div>
			) : (
				<p className={`${PANEL} text-muted m-0 text-[13px]`}>
					<span>
						Server metrics come from an Azure Monitor step in the pipeline, and this run has none.
						Add the step, or check its log if it is there.{' '}
						<a
							className="text-accent font-semibold hover:underline"
							href={`${SETUP_URL}#server-metrics`}
							rel="noreferrer"
							target="_blank"
						>
							Setup guide
						</a>
					</span>
				</p>
			)}
		</div>
	);
}

function SectionHead({ legend, note, title }: { legend?: string; note: string; title: string }) {
	return (
		<div className="flex items-baseline justify-between gap-4 pt-2">
			<h2 className="m-0 flex items-baseline gap-2 text-[16px] font-semibold">
				{title}
				<span className="text-muted text-[12px] font-normal">{note}</span>
			</h2>
			{legend && <span className="text-faint text-[12px]">{legend}</span>}
		</div>
	);
}

export function TimelineEmpty({ wide }: { wide: boolean }) {
	return (
		<section className={`${PANEL} justify-center ${wide ? 'col-span-4' : 'col-span-3'}`}>
			<h3 className="m-0 text-[14px] font-semibold">This run has no k6 request timeline</h3>
			<p className="m-0 text-[14px]">
				k6 saved only run totals, so this run cannot be charted over time. Add this flag to the k6
				command and later runs chart response time, throughput, failures and VUs here:
			</p>
			<code className="bg-subtle border-line self-start rounded-[4px] border px-2 py-1 text-[12px]">
				--out csv=timeline.csv
			</code>
			<a
				className="text-accent self-start text-[14px] font-semibold hover:underline"
				href={`${SETUP_URL}#timeline`}
				rel="noreferrer"
				target="_blank"
			>
				Setup guide
			</a>
		</section>
	);
}

// k6's all-requests p95 limit, if the test declares one: k6 checks it over the whole run, not per bucket.
function LatencyChart({ axis, result }: { axis: TTimeAxis; result: TLoadTestResult }) {
	const t = result.timeline!;
	const threshold = result.thresholds?.find(
		th => th.metric === 'http_req_duration' && /^p\(95\)<\d/.test(th.condition)
	);
	const limit = threshold && Number(threshold.condition.slice('p(95)<'.length));
	const p95 = t.p95.map(v => v ?? 0);
	const peak = Math.max(...p95);
	return (
		<Chart
			axis={axis}
			axisFmt={fmtAxisMs}
			fmt={fmtMs}
			height={160}
			intervals={3}
			legend
			limit={
				limit
					? {
							label: `All-requests p95 limit, checked over the whole run (${threshold.ok ? 'passed' : 'failed'})`,
							value: limit
						}
					: undefined
			}
			note={`highest p95, at ${fmtTickTime(p95.indexOf(peak) * t.stepS)}${limit ? '' : ' · no limit set'}`}
			readout="p95"
			risk={threshold && !threshold.ok}
			series={[
				{
					kind: 'band',
					label: 'p50-p90',
					lo: t.p50,
					stepS: t.stepS,
					tone: 'accent',
					values: t.p90
				},
				{ kind: 'line', label: 'p95', stepS: t.stepS, tone: 'accent', values: t.p95 }
			]}
			stat={fmtMs(peak)}
			sub={`All requests, per ${t.stepS} seconds`}
			title="Response time"
		/>
	);
}

function ClientCharts({ axis, result }: { axis: TTimeAxis; result: TLoadTestResult }) {
	const t = result.timeline!;
	const { failed, requests } = result.totals;
	const vusPeak = Math.max(...t.vus);
	return (
		<>
			<Chart
				axis={axis}
				axisFmt={fmtNum}
				fmt={fmtRps}
				height={96}
				intervals={2}
				note="average"
				series={[
					{
						kind: 'line',
						label: 'req/s',
						stepS: t.stepS,
						tone: 'accent',
						values: t.requests.map(n => n / t.stepS)
					}
				]}
				stat={fmtRps(result.totals.rps ?? requests / Math.max(1, result.meta.durationS))}
				sub="Requests per second"
				title="Throughput"
			/>
			<Chart
				axis={axis}
				fmt={fmtNum}
				height={96}
				intervals={2}
				note={`${requests ? ((failed / requests) * 100).toFixed(1) : '0.0'}% of requests`}
				risk={failed > 0}
				series={[{ kind: 'bars', label: 'failed', stepS: t.stepS, tone: 'risk', values: t.failed }]}
				stat={String(failed)}
				sub={`Per ${t.stepS} seconds`}
				title="Failed requests"
			/>
			<Chart
				axis={axis}
				fmt={fmtNum}
				height={96}
				intervals={2}
				note={`peak, at ${fmtTickTime(t.vus.indexOf(vusPeak) * t.stepS)}`}
				series={[{ kind: 'step', label: 'VUs', stepS: t.stepS, tone: 'accent', values: t.vus }]}
				stat={String(vusPeak)}
				sub="Active"
				title="Virtual users"
			/>
		</>
	);
}

function ResourceChart({ axis, resource: r }: { axis: TTimeAxis; resource: TServerResource }) {
	const withData = r.metrics.filter(m => m.points.length);
	const title = r.agent ? 'k6 agent CPU' : r.name;
	const sub = r.agent ? 'Pipeline agent' : r.kind;
	if (!withData.length) {
		return (
			<section className={PANEL}>
				<ChartHead note="" stat="" sub={sub} title={title} />
				<div className="bg-subtle flex min-h-[112px] flex-col items-center justify-center gap-1 rounded-[4px] p-4 text-center">
					<span className="text-[14px]">Azure Monitor returned no points</span>
					<span className="text-muted max-w-[420px] text-[12px]">
						Check the resource ID and that the service connection has Monitoring Reader. Runs under
						2 minutes can also finish before Azure Monitor has a point.
					</span>
				</div>
			</section>
		);
	}
	const top = withData.reduce((a, b) => (b.peak > a.peak ? b : a));
	const sat = top.peak >= SATURATED;
	const when = `at ${top.points.indexOf(top.peak)}m`;
	return (
		<Chart
			axis={axis}
			fmt={fmtPct0}
			height={96}
			intervals={2}
			legend={!r.agent}
			limit={{ label: '', value: SATURATED }}
			max={100}
			note={sat ? `${top.name} saturated, ${when}` : `peak ${top.name}, ${when}`}
			readout={top.name}
			risk={sat}
			riskAt={SATURATED}
			series={withData.map((m, i) => ({
				kind: 'line',
				label: m.name,
				markers: true,
				stepS: 60,
				tone: i ? 'series' : 'accent',
				values: m.points
			}))}
			stat={`${top.peak}%`}
			sub={sub}
			title={title}
		/>
	);
}

function ChartHead({
	note,
	risk,
	stat,
	sub,
	title
}: {
	note: string;
	risk?: boolean;
	stat: string;
	sub: string;
	title: string;
}) {
	return (
		<div className="flex justify-between gap-3">
			<div className="min-w-0">
				<h3 className="m-0 truncate text-[14px] font-semibold" title={title}>
					{title}
				</h3>
				<p className="text-muted m-0 truncate text-[12px]">{sub}</p>
			</div>
			{stat && (
				<div className="shrink-0 text-right">
					<div
						className={`tabular text-[20px] leading-tight font-semibold ${risk ? 'text-risk' : ''}`}
					>
						{stat}
					</div>
					<div className={`text-[12px] ${risk ? 'text-risk' : 'text-muted'}`}>{note}</div>
				</div>
			)}
		</div>
	);
}

// Point i of a series sits at i * stepS on the run's axis; the last value holds to the end of the run.
function Chart(p: TChartProps) {
	const { at, durationS, setAt, ticks } = p.axis;
	const all = p.series.flatMap(s => [...s.values, ...(s.lo ?? [])]).filter(v => v !== null);
	const max = p.max ?? niceCeil(Math.max(p.limit?.value ?? 0, ...all) * 1.05, p.intervals);
	const x = (t: number) => (Math.min(t, durationS) / durationS) * VIEW_W;
	const y = (v: number) => p.height * (1 - Math.min(v, max) / max);
	const pts = (vs: Array<number | null>, stepS: number) => {
		const out = vs.flatMap((v, i) => (v === null ? [] : [[x(i * stepS), y(v)] as const]));
		return out.length ? [...out, [VIEW_W, out.at(-1)![1]] as const] : out;
	};
	const primary = p.series.find(s => s.kind !== 'band')!;
	const hovered = at === undefined ? null : valueAt(primary, at);
	const hot = hovered !== null && p.riskAt !== undefined && hovered >= p.riskAt;
	const legendValue = (s: TSeries) => {
		if (at === undefined) {
			return undefined;
		}
		const v = valueAt(s, at);
		if (s.kind === 'band') {
			const lo = s.lo && valueAt({ ...s, values: s.lo }, at);
			return v === null || lo == null ? undefined : `${p.fmt(lo)}-${p.fmt(v)}`;
		}
		return v === null ? undefined : p.fmt(v);
	};
	return (
		<section className={PANEL}>
			<ChartHead
				note={
					hovered === null
						? p.note
						: `${p.readout ? `${p.readout} ` : ''}at ${fmtAt(at!)}${hot ? ' · saturated' : ''}`
				}
				risk={hovered === null ? p.risk : hot}
				stat={hovered === null ? p.stat : p.fmt(hovered)}
				sub={p.sub}
				title={p.title}
			/>
			<div className="flex gap-2">
				<div className="text-faint relative w-10 shrink-0 text-right text-[12px]">
					{Array.from({ length: p.intervals + 1 }, (_, k) => (
						<span
							className="absolute right-0 -translate-y-1/2"
							key={k}
							style={{ top: (k * p.height) / p.intervals }}
						>
							{(p.axisFmt ?? p.fmt)(max - (k * max) / p.intervals)}
						</span>
					))}
				</div>
				<div
					className="relative min-w-0 flex-1"
					onPointerLeave={() => setAt(undefined)}
					onPointerMove={e => {
						const box = e.currentTarget.getBoundingClientRect();
						setAt(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * durationS);
					}}
					style={{ height: p.height }}
				>
					<svg
						aria-hidden
						className="absolute inset-0 h-full w-full overflow-visible"
						preserveAspectRatio="none"
						viewBox={`0 0 ${VIEW_W} ${p.height}`}
					>
						{Array.from({ length: p.intervals + 1 }, (_, k) => (
							<line
								className="stroke-line"
								key={k}
								vectorEffect="non-scaling-stroke"
								x1={0}
								x2={VIEW_W}
								y1={(k * p.height) / p.intervals}
								y2={(k * p.height) / p.intervals}
							/>
						))}
						{p.series.map(s => {
							if (s.kind === 'band') {
								const hi = pts(s.values, s.stepS);
								const lo = pts(s.lo ?? [], s.stepS).reverse();
								return (
									<polygon
										className={`${FILL[s.tone]} opacity-20`}
										key={s.label}
										points={[...hi, ...lo].map(q => q.join(',')).join(' ')}
									/>
								);
							}
							if (s.kind === 'bars') {
								const w = Math.max(1, x(s.stepS) - 2);
								return (
									<g className={FILL[s.tone]} key={s.label}>
										{s.values.map((v, i) =>
											v ? (
												<rect
													height={p.height - y(v)}
													key={i}
													width={Math.min(w, VIEW_W - x(i * s.stepS) - 1)}
													x={x(i * s.stepS) + 1}
													y={y(v)}
												/>
											) : null
										)}
									</g>
								);
							}
							const line = pts(s.values, s.stepS);
							const d =
								s.kind === 'step'
									? line.map((q, i) => (i ? `H${q[0]}V${q[1]}` : `M${q[0]} ${q[1]}`)).join('')
									: line.map((q, i) => `${i ? 'L' : 'M'}${q[0]} ${q[1]}`).join('');
							return (
								<path
									className={STROKE[s.tone]}
									d={d}
									fill="none"
									key={s.label}
									strokeWidth={s === primary ? 2 : 1.5}
									vectorEffect="non-scaling-stroke"
								/>
							);
						})}
						{p.limit && (
							<line
								className="stroke-line-strong"
								strokeDasharray="4 3"
								vectorEffect="non-scaling-stroke"
								x1={0}
								x2={VIEW_W}
								y1={y(p.limit.value)}
								y2={y(p.limit.value)}
							/>
						)}
					</svg>
					{p.limit?.label && (
						<span
							className="text-muted absolute left-1 text-[12px]"
							style={{ top: y(p.limit.value) - 18 }}
						>
							{p.limit.label}
						</span>
					)}
					{p.series
						.filter(s => s.markers)
						.flatMap(s =>
							s.values.map((v, i) =>
								v === null ? null : (
									<Dot
										key={`${s.label}${i}`}
										left={x(i * s.stepS) / VIEW_W}
										small
										tone={s.tone}
										top={y(v)}
									/>
								)
							)
						)}
					{at !== undefined && (
						<>
							<span
								className="border-fg/50 pointer-events-none absolute inset-y-0 border-l border-dashed"
								style={{ left: `${(at / durationS) * 100}%` }}
							/>
							{p.series
								.filter(s => s.kind !== 'band')
								.map(s => {
									const v = valueAt(s, at);
									return v ? (
										<Dot key={s.label} left={at / durationS} tone={s.tone} top={y(v)} />
									) : null;
								})}
						</>
					)}
				</div>
			</div>
			<div className="text-faint relative ml-12 h-4 text-[12px]">
				{ticks.map(t => (
					<span
						className={`absolute ${t ? '-translate-x-1/2' : ''}`}
						key={t}
						style={{ left: `${(t / durationS) * 100}%` }}
					>
						{fmtTickTime(t)}
					</span>
				))}
			</div>
			{p.legend && (
				<div className="text-muted ml-12 flex flex-wrap gap-4 text-[12px]">
					{p.series.map(s => (
						<span className="flex items-center gap-1.5" key={s.label}>
							<span
								className={`${BG[s.tone]} inline-block w-3.5 ${s.kind === 'band' ? 'h-2 opacity-35' : 'h-0.5'}`}
							/>
							{s.label}
							{legendValue(s) && <b className="text-fg font-semibold">{legendValue(s)}</b>}
						</span>
					))}
					{p.limit?.label && (
						<span className="flex items-center gap-1.5">
							<span className="border-line-strong inline-block w-3.5 border-t border-dashed" />
							Whole-run limit
							{at !== undefined && <b className="text-fg font-semibold">{p.fmt(p.limit.value)}</b>}
						</span>
					)}
				</div>
			)}
		</section>
	);
}

function Dot({
	left,
	small,
	tone,
	top
}: {
	left: number;
	small?: boolean;
	tone: TSeriesTone;
	top: number;
}) {
	return (
		<span
			className={`${BG[tone]} pointer-events-none absolute -translate-1/2 rounded-full ${small ? 'size-1.5' : 'border-card size-2.5 border-2'}`}
			style={{ left: `${left * 100}%`, top }}
		/>
	);
}
