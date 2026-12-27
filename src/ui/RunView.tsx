import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import {
	FAIL_TOLERANCE_PT,
	failedThresholds,
	resultKey,
	scopeLabel,
	screenP95,
	slowest,
	failPct
} from '../../shared/contract.ts';
import type {
	TCheck,
	TEndpointMetrics,
	TLoadTestResult,
	TRowStatus,
	TScreenMetrics,
	TThreshold
} from '../../shared/contract.types.ts';
import type { TBuildInfo } from '../ado/map.types.ts';
import {
	generateBaselinesQueryKey,
	generateConfigQueryKey,
	generateNotesQueryKey,
	generateReportUrlQueryKey,
	generateResultsQueryKey,
	generateRunQueryKey,
	generateRunsQueryKey
} from '../data.queryKeys.ts';
import {
	getBuild,
	getConfig,
	indexBuild,
	listBaselines,
	listNotes,
	listRuns,
	loadResults,
	navigate,
	reportUrl,
	setBaseline,
	setNote
} from '../data.ts';
import { AlertPanel } from './AlertPanel.tsx';
import { judge, runRules, settingOf } from './alerts.ts';
import { Button, StatusChip } from './controls.tsx';
import {
	endpointRows,
	endpointsOfScreen,
	fmtCount,
	fmtDelta,
	fmtDeltaPct,
	fmtMs,
	fmtPct,
	fmtRps,
	fmtTick,
	fmtWhen,
	plural,
	profileLabel,
	resultLabel,
	scaleOf,
	SATURATED,
	screenRows,
	serverNote,
	shortName,
	sortResults,
	splitMetric
} from './format.ts';
import type { TRow } from './format.types.ts';
import { MetricsTab, TimelineEmpty } from './MetricsTab.tsx';

// What the run is measured against: the baseline, or another run the user picked.
interface TComparison {
	buildId: number;
	buildNumber: string;
	endpoints: Array<TEndpointMetrics>;
	picked: boolean;
	screens: Array<TScreenMetrics>;
	when: string;
}

const keyLabel = (r: TLoadTestResult) =>
	`${scopeLabel(r.meta.scope)} · ${profileLabel(r.meta)} · ${r.meta.role} · ${r.meta.env}`;
const fmtDuration = (s: number) =>
	`${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, '0')}s`;
const ROW_LIMIT = 15;

const POLL_MS = 30_000;

const RUN_TABS = [
	['endpoints', 'Endpoints'],
	['alerts', 'Alerts'],
	['metrics', 'Metrics']
] as const;
type TRunTab = (typeof RUN_TABS)[number][0];

export function RunView({ buildId, inHub }: { buildId: number; inHub?: boolean }) {
	const [picked, setPicked] = useState<string>();
	const run = useQuery({
		queryFn: async () => {
			const [build, results] = await Promise.all([getBuild(buildId), loadResults(buildId)]);
			indexBuild(build, results).catch(error =>
				reportError(new Error('Load tests: indexing this run failed', { cause: error }))
			);
			return { build, results: sortResults(results) };
		},
		queryKey: generateRunQueryKey(buildId),
		// Polls while the build runs; an error stops the polling and shows Retry.
		refetchInterval: query =>
			query.state.status === 'error' || query.state.data?.build.status === 'completed'
				? false
				: POLL_MS
	});

	if (run.isPending) {
		return (
			<Shell>
				<p className="text-muted">Loading load test results...</p>
			</Shell>
		);
	}
	if (run.isError) {
		return (
			<Shell>
				<Notice action={<Button onClick={() => run.refetch()}>Retry</Button>} tone="risk">
					Couldn&apos;t load this run&apos;s load test results: {run.error.message}
				</Notice>
			</Shell>
		);
	}
	const { build, results } = run.data;
	const key = results.some(r => resultKey(r.meta) === picked)
		? picked
		: results[0] && resultKey(results[0].meta);
	const result = results.find(r => resultKey(r.meta) === key);
	if (!result && build.status !== 'completed') {
		return (
			<Shell>
				<p className="text-[16px] font-semibold">The load test is running</p>
				<p className="text-muted mt-1">
					A run takes about 7 minutes per account. Results show here when it finishes.
				</p>
			</Shell>
		);
	}
	if (!result) {
		return (
			<Shell>
				<p className="text-[16px] font-semibold">This run has no load test results</p>
				<p className="text-muted mt-1">
					The run may still be in progress, or retention has deleted its results.
				</p>
			</Shell>
		);
	}
	return (
		<ResultView
			build={build}
			inHub={inHub}
			key={`${buildId}|${key}`}
			onPick={setPicked}
			result={result}
			results={results}
		/>
	);
}

function ResultView({
	build,
	inHub,
	onPick,
	result,
	results
}: {
	build: TBuildInfo;
	inHub?: boolean;
	onPick: (key: string) => void;
	result: TLoadTestResult;
	results: Array<TLoadTestResult>;
}) {
	const key = resultKey(result.meta);
	const queryClient = useQueryClient();
	const baseline = useQuery({
		queryFn: listBaselines,
		queryKey: generateBaselinesQueryKey(),
		select: baselines => baselines.find(b => resultKey(b) === key)
	});
	const reportPath = result.meta.reports[0];
	const report = useQuery({
		queryFn: () => reportUrl(build.id, reportPath),
		queryKey: generateReportUrlQueryKey(build.id, reportPath)
	});
	const [comparing, setComparing] = useState(false);
	const runs = useQuery({
		enabled: comparing,
		queryFn: listRuns,
		queryKey: generateRunsQueryKey(),
		select: all =>
			all
				.filter(
					r =>
						r.buildId !== build.id &&
						r.scope === result.meta.scope &&
						r.profile === result.meta.profile &&
						r.account === result.meta.account &&
						r.env === result.meta.env
				)
				.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
	});
	const [pickedId, setPickedId] = useState<number>();
	const pickedRun = runs.data?.find(r => r.buildId === pickedId);
	const other = useQuery({
		queryFn: pickedRun ? () => loadResults(pickedRun.buildId) : skipToken,
		queryKey: generateResultsQueryKey(pickedRun?.buildId),
		select: otherResults => otherResults.find(r => resultKey(r.meta) === key)
	});
	const [confirming, setConfirming] = useState(false);
	const promote = useMutation({
		mutationFn: () => setBaseline(build, result),
		onSuccess: () => {
			setConfirming(false);
			setPickedId(undefined);
			return queryClient.invalidateQueries({ queryKey: generateBaselinesQueryKey() });
		}
	});
	const busy = promote.isPending;
	const [screen, setScreen] = useState<string>();
	const [showAll, setShowAll] = useState(false);
	const [tab, setTab] = useState<TRunTab>('endpoints');
	const saturatedCount = (result.server ?? [])
		.flatMap(r => r.metrics)
		.filter(m => m.peak >= SATURATED).length;
	const rules = runRules(result, baseline.data);
	const firing = baseline.isPending
		? 0
		: rules.filter(r => judge(r, settingOf(r)).state === 'firing').length;
	const tabNote = {
		alerts: firing ? `${firing} firing` : undefined,
		endpoints: undefined,
		metrics: saturatedCount ? `${saturatedCount} saturated` : undefined
	} satisfies Record<TRunTab, string | undefined>;
	const appInsights = useQuery({
		queryFn: getConfig,
		queryKey: generateConfigQueryKey(),
		select: c => c.appInsights?.find(l => l.env === result.meta.env)?.url
	});
	const failedTh = failedThresholds(result);

	const base = baseline.data;
	const isBaseline = base?.buildId === build.id;
	const picked: TComparison | undefined = pickedRun &&
		other.data && {
			buildId: pickedRun.buildId,
			buildNumber: pickedRun.buildNumber,
			endpoints: other.data.endpoints,
			picked: true,
			screens: other.data.screens,
			when: pickedRun.startedAt
		};
	const comparison: TComparison | undefined =
		picked ??
		(base && {
			buildId: base.buildId,
			buildNumber: base.buildNumber,
			endpoints: base.endpoints,
			picked: false,
			screens: base.screens,
			when: base.setAt
		});
	const self = comparison?.buildId === build.id;
	const multiScreen = result.screens.length > 1;
	const allRows = endpointRows(result.endpoints, comparison?.endpoints);
	const regressed = allRows.filter(r => r.status === 'regressed').length;
	const failing = allRows.filter(r => r.status === 'failing').length;

	let actionError: string | undefined;
	if (promote.isError) {
		actionError = `Couldn't set the baseline: ${promote.error.message}`;
	} else if (runs.isError) {
		actionError = `Couldn't list runs to compare with: ${runs.error.message}`;
	} else if (other.isError) {
		actionError = `Couldn't load the run to compare with: ${other.error.message}`;
	} else if (pickedRun && other.isSuccess && !other.data) {
		actionError = `Couldn't load the run to compare with: run #${pickedRun.buildNumber} no longer has its results`;
	}

	const against =
		comparison &&
		`${comparison.picked ? 'run' : 'the baseline'} #${comparison.buildNumber} from ${fmtWhen(comparison.when)}`;
	const server = serverNote(result.server);
	let notice: ReactNode;
	let risky = true;
	if (baseline.isPending) {
		notice = <Notice tone="info">Loading the baseline...</Notice>;
	} else if (baseline.isError) {
		notice = (
			<Notice action={<Button onClick={() => baseline.refetch()}>Retry</Button>} tone="risk">
				Couldn&apos;t load the baseline: {baseline.error.message}
			</Notice>
		);
	} else if (confirming && base) {
		notice = (
			<Notice
				action={
					<>
						<Button disabled={busy} onClick={() => promote.mutate()} primary>
							Replace baseline
						</Button>
						<Button disabled={busy} onClick={() => setConfirming(false)}>
							Cancel
						</Button>
					</>
				}
				tone="warn"
			>
				Replace the baseline #{base.buildNumber} (set by {base.setBy} on {fmtWhen(base.setAt)}) with
				this run?
			</Notice>
		);
	} else if (failedTh.length) {
		notice = (
			<Notice tone="risk">
				{plural(failedTh.length, 'k6 threshold')} failed, so this run fails ({keyLabel(result)}):{' '}
				{failedTh
					.map(t => {
						const { metric, tag } = splitMetric(t.metric);
						return `${tag ?? metric} ${t.condition}`;
					})
					.join(', ')}
				. {server}
			</Notice>
		);
	} else if (regressed + failing > 0 && comparison && !self) {
		const parts = [regressed && `${regressed} slower`, failing && `${failing} failing more`]
			.filter(Boolean)
			.join(', ');
		notice = (
			<Notice tone="risk">
				{plural(regressed + failing, 'endpoint')} regressed against {against} ({keyLabel(result)}):{' '}
				{parts}. {server}
			</Notice>
		);
	} else if (picked) {
		risky = false;
		notice = <Notice tone="info">Compared with {against} instead of the baseline.</Notice>;
	} else if (base && isBaseline) {
		risky = false;
		notice = (
			<Notice tone="info">
				This run is the current baseline for {keyLabel(result)}. Set by {base.setBy} on{' '}
				{fmtWhen(base.setAt)}.
			</Notice>
		);
	} else if (base) {
		risky = false;
		notice = (
			<Notice tone="info">
				Compared with {against} for {keyLabel(result)}, set by {base.setBy}.
			</Notice>
		);
	} else if (failing) {
		notice = (
			<Notice tone="risk">
				{plural(failing, 'endpoint')} failed more than {fmtPct(FAIL_TOLERANCE_PT)} of requests. No
				baseline yet for {keyLabel(result)}. {server}
			</Notice>
		);
	} else {
		risky = false;
		notice = (
			<Notice tone="info">
				No baseline yet for {keyLabel(result)}. Set this run as the baseline to compare the next
				run.
			</Notice>
		);
	}

	// A baseline saved before it kept metric levels gets them when its own run is set again.
	const canSetHere = baseline.isSuccess && (!base || (isBaseline && !base.levels));
	let alerts: ReactNode;
	if (baseline.isPending) {
		alerts = <p className="text-muted">Loading the baseline...</p>;
	} else if (rules.length) {
		alerts = (
			<AlertPanel
				action={
					canSetHere && (
						<>
							{promote.isError && (
								<span className="text-risk" role="alert">
									{actionError}
								</span>
							)}
							<Button disabled={busy} onClick={() => promote.mutate()} primary>
								{base ? 'Update baseline' : 'Set this run as baseline'}
							</Button>
						</>
					)
				}
				baseline={base}
				fallback={
					baseline.isError
						? "Couldn't load the baseline, so thresholds come from the k6 test and defaults."
						: 'No baseline yet, so thresholds come from the k6 test and defaults. A baseline sets them all.'
				}
				key={base?.setAt}
				rules={rules}
			/>
		);
	}

	const withScope = new Set(results.map(r => r.meta.scope)).size > 1;
	const withEnv = new Set(results.map(r => r.meta.env)).size > 1;
	const slow = slowest(result);
	const sp95 = screenP95(result);
	const slowScreen = result.screens.find(s => s.p95 === sp95);
	const baseScreenP95 = comparison && Math.max(0, ...comparison.screens.map(s => s.p95));

	const screenRowsView = screenRows(result.screens, comparison?.screens);
	const tableRows = screen
		? endpointRows(endpointsOfScreen(result, screen), comparison?.endpoints)
		: allRows;
	const visible = showAll
		? tableRows
		: tableRows.filter(
				(r, i) => i < ROW_LIMIT || r.status === 'regressed' || r.status === 'failing'
			);

	const vsLabel = comparison?.picked ? `vs #${comparison.buildNumber}` : 'vs baseline';
	let vsKpi: ReactNode;
	if (!comparison || self) {
		vsKpi = (
			<Kpi
				label="vs baseline"
				sub={self ? 'this run is the baseline' : 'no baseline yet'}
				value="-"
			/>
		);
	} else if (regressed + failing > 0) {
		vsKpi = (
			<Kpi
				label={vsLabel}
				risk
				sub={`of ${allRows.length} endpoints regressed`}
				value={String(regressed + failing)}
			/>
		);
	} else {
		vsKpi = (
			<Kpi
				label={vsLabel}
				sub={`screen p95, was ${fmtMs(baseScreenP95 ?? 0)}`}
				value={fmtDelta(sp95, baseScreenP95)}
			/>
		);
	}

	return (
		<Shell>
			{inHub && (
				<header className="mb-5 flex items-start gap-4">
					<div className="min-w-0 flex-1">
						<h1 className="text-[20px] font-semibold">
							#{build.buildNumber} · {scopeLabel(result.meta.scope)} · {profileLabel(result.meta)}
						</h1>
						<p className="text-muted tabular mt-1">
							Run by {build.requestedBy} · {fmtWhen(result.meta.startedAt)} ·{' '}
							{fmtDuration(result.meta.durationS)} · {result.meta.env}
						</p>
					</div>
					<Button onClick={() => navigate(build.webUrl)}>Open pipeline run</Button>
				</header>
			)}

			<div className="mb-4 flex flex-wrap items-center gap-2">
				{results.length > 1 && (
					<div aria-label="Result" className="flex flex-wrap gap-1" role="group">
						{results.map(r => {
							const k = resultKey(r.meta);
							const on = k === key;
							return (
								<button
									aria-pressed={on}
									className={`h-8 rounded-[2px] border px-3 text-[14px] ${on ? 'bg-btn border-transparent font-semibold' : 'border-line hover:bg-subtle'}`}
									key={k}
									onClick={() => onPick(k)}
									type="button"
								>
									{resultLabel(r, { withEnv, withScope })}
								</button>
							);
						})}
					</div>
				)}
				<div className="flex-1" />
				{appInsights.data && (
					<Button
						onClick={() => window.open(appInsights.data, '_blank', 'noopener')}
						title={`Application Insights for ${result.meta.env}`}
					>
						View in App Insights
					</Button>
				)}
				{!isBaseline && baseline.isSuccess && (
					<Button disabled={busy} onClick={() => (base ? setConfirming(true) : promote.mutate())}>
						Set as baseline
					</Button>
				)}
				{runs.data ? (
					<label className="flex items-center gap-2 text-[13px]">
						<span className="text-muted">Compare with</span>
						<select
							autoFocus
							className="border-line-strong bg-card text-fg h-8 rounded-[2px] border px-2 text-[13px]"
							onChange={e => setPickedId(Number(e.target.value) || undefined)}
							value={pickedId ?? ''}
						>
							<option value="">{base ? `Baseline #${base.buildNumber}` : 'No baseline'}</option>
							{runs.data.map(r => (
								<option key={r.id} value={r.buildId}>
									#{r.buildNumber} · {fmtWhen(r.startedAt)} · {r.requestedBy}
								</option>
							))}
						</select>
					</label>
				) : (
					<Button onClick={() => (comparing ? runs.refetch() : setComparing(true))}>
						Compare with run...
					</Button>
				)}
				<Button
					disabled={!report.data}
					onClick={() => report.data && window.open(report.data, '_blank', 'noopener')}
					primary
					title={report.data ? undefined : 'The report is not available for this run'}
				>
					Open full report
				</Button>
			</div>

			<div className="mb-5 flex flex-col gap-2">
				{notice}
				{!risky && server?.startsWith('The k6 agent') && <Notice tone="warn">{server}</Notice>}
				{actionError && <Notice tone="risk">{actionError}</Notice>}
				<RunNote buildId={build.id} />
			</div>

			<dl className="mb-6 grid grid-cols-7">
				<Kpi
					label={multiScreen ? 'Slowest screen' : 'Screen p95'}
					sub={multiScreen ? slowScreen?.name : slowScreen && `p50 ${fmtMs(slowScreen.p50)}`}
					value={fmtMs(sp95)}
				/>
				<Kpi
					label="Requests"
					sub={`${fmtCount(result.screens.reduce((n, s) => n + s.count, 0))} screen loads`}
					value={fmtCount(result.totals.requests)}
				/>
				<Kpi
					label="Failed"
					risk={result.totals.failed > 0}
					sub={`${fmtPct(failPct(result))} of requests`}
					value={fmtCount(result.totals.failed)}
				/>
				<Kpi label="Slowest endpoint" sub={slow?.name} value={slow ? fmtMs(slow.p95) : '-'} />
				<Kpi
					label="Throughput"
					sub={result.totals.peakVus ? `peak ${result.totals.peakVus} VUs` : undefined}
					value={result.totals.rps === undefined ? '-' : fmtRps(result.totals.rps)}
				/>
				<Kpi
					label="TTFB p95"
					sub="time to first byte"
					value={result.totals.ttfbP95 === undefined ? '-' : fmtMs(result.totals.ttfbP95)}
				/>
				{vsKpi}
			</dl>

			{!!(result.thresholds?.length || result.checks?.length) && (
				<div className="mb-6 grid grid-cols-2 gap-6">
					<ThresholdsPanel thresholds={result.thresholds ?? []} />
					<ChecksPanel checks={result.checks ?? []} />
				</div>
			)}

			<div aria-label="Run details" className="border-line mb-5 flex gap-1 border-b" role="tablist">
				{RUN_TABS.map(([id, label]) => (
					<button
						aria-selected={tab === id}
						className={`-mb-px h-10 border-b-2 px-3 text-sm ${tab === id ? 'border-accent font-semibold' : 'text-muted hover:text-fg border-transparent'}`}
						key={id}
						onClick={() => setTab(id)}
						role="tab"
						type="button"
					>
						{label}
						{tabNote[id] && <span className="text-risk ml-1.5 font-semibold">{tabNote[id]}</span>}
					</button>
				))}
			</div>
			<div role="tabpanel">
				{tab === 'metrics' && <MetricsTab result={result} />}
				{tab === 'alerts' && (
					<div className="flex flex-col gap-4">
						{alerts}
						{!result.timeline && <TimelineEmpty wide />}
					</div>
				)}
				{tab === 'endpoints' && (
					<>
						{multiScreen && !screen ? (
							<BarTable
								comparison={comparison}
								footer={
									<p className="text-muted mt-3 text-[13px]">Open a screen to see its endpoints.</p>
								}
								lead="Screen"
								rows={screenRowsView.map(r => ({
									...r,
									key: r.item.name,
									method: 'UI',
									name: r.item.name,
									onOpen: () => {
										setScreen(r.item.name);
										setShowAll(false);
									},
									tag: `${fmtCount(r.item.count)} req`
								}))}
								self={self}
								title="Screens by p95 load time"
							/>
						) : (
							<BarTable
								back={screen ? () => setScreen(undefined) : undefined}
								comparison={comparison}
								footer={
									visible.length < tableRows.length && (
										<button
											className="text-accent mt-3 text-[14px] font-semibold hover:underline"
											onClick={() => setShowAll(true)}
											type="button"
										>
											Show all {tableRows.length} endpoints
										</button>
									)
								}
								lead="Endpoint"
								rows={visible.map(r => ({
									...r,
									key: `${r.item.screen ?? ''}|${r.item.name}`,
									method: r.item.method,
									name: shortName(r.item)
								}))}
								self={self}
								title={screen ? `${screen}: endpoints by p95` : 'Endpoints by p95'}
							/>
						)}
					</>
				)}
			</div>
		</Shell>
	);
}

// The run's note: one line anyone in the project can set, shown on the run and in Trends.
function RunNote({ buildId }: { buildId: number }) {
	const queryClient = useQueryClient();
	const note = useQuery({
		queryFn: listNotes,
		queryKey: generateNotesQueryKey(),
		select: notes => notes.find(n => n.id === String(buildId))
	});
	const [draft, setDraft] = useState<string>();
	const save = useMutation({
		mutationFn: (text: string) => setNote(buildId, text),
		onSuccess: () => {
			setDraft(undefined);
			return queryClient.invalidateQueries({ queryKey: generateNotesQueryKey() });
		}
	});
	if (note.isPending) {
		return null;
	}
	if (draft !== undefined) {
		return (
			<form
				className="flex items-center gap-2"
				onSubmit={e => {
					e.preventDefault();
					save.mutate(draft);
				}}
			>
				<input
					aria-label="Run note"
					autoFocus
					className="border-line-strong bg-card h-8 flex-1 rounded-[2px] border px-2 text-[14px]"
					maxLength={200}
					onChange={e => setDraft(e.target.value)}
					placeholder="What was different about this run, e.g. after the DB index deploy"
					value={draft}
				/>
				<Button disabled={save.isPending} primary type="submit">
					{save.isPending ? 'Saving...' : 'Save note'}
				</Button>
				<Button disabled={save.isPending} onClick={() => setDraft(undefined)}>
					Cancel
				</Button>
				{save.isError && <span className="text-risk text-[13px]">{save.error.message}</span>}
			</form>
		);
	}
	const text = note.data?.text;
	return (
		<div className="flex items-center gap-3 text-[14px]">
			{text ? (
				<span className="min-w-0 flex-1">
					<span className="font-semibold">Note:</span> {text}
					<span className="text-muted text-[13px]">
						{' '}
						· {note.data!.setBy}, {fmtWhen(note.data!.setAt)}
					</span>
				</span>
			) : (
				<span className="text-muted flex-1 text-[13px]">
					{note.isError ? `Couldn't load the note: ${note.error.message}` : 'No note on this run.'}
				</span>
			)}
			{note.isSuccess && (
				<button
					className="text-accent text-[13px] font-semibold hover:underline"
					onClick={() => setDraft(text ?? '')}
					type="button"
				>
					{text ? 'Edit note' : 'Add note'}
				</button>
			)}
		</div>
	);
}

const PANEL = 'border-line rounded-[4px] border';
const PANEL_HEAD = 'border-line flex items-baseline gap-2 border-b px-4 py-3';

// The k6 thresholds the script declared; one failing fails the run.
function ThresholdsPanel({ thresholds }: { thresholds: Array<TThreshold> }) {
	const failed = thresholds.filter(t => !t.ok).length;
	return (
		<section className={PANEL}>
			<div className={PANEL_HEAD}>
				<h2 className="m-0 flex-1 text-[15px] font-semibold">k6 thresholds</h2>
				<span className={`text-[13px] ${failed ? 'text-risk font-semibold' : 'text-muted'}`}>
					{thresholds.length
						? `${failed ? `${failed} failed` : 'All passed'} · ${thresholds.length} declared`
						: 'None declared'}
				</span>
			</div>
			{thresholds.length ? (
				<table className="tabular w-full border-collapse text-[14px]">
					<tbody>
						{[...thresholds]
							.sort((a, b) => Number(a.ok) - Number(b.ok))
							.map(t => {
								const { metric, tag } = splitMetric(t.metric);
								return (
									<tr
										className="border-line border-b last:border-b-0"
										key={`${t.test ?? ''}|${t.metric}|${t.condition}`}
									>
										<td className="px-4 py-2">
											{tag ?? 'All requests'}
											<span className="text-muted ml-2 font-mono text-[12px]">{metric}</span>
											{t.test && <span className="text-muted ml-2 text-[12px]">{t.test}</span>}
										</td>
										<td className="text-muted px-2 py-2 font-mono text-[13px]">{t.condition}</td>
										<td className="w-24 px-4 py-2">
											<Verdict ok={t.ok} />
										</td>
									</tr>
								);
							})}
					</tbody>
				</table>
			) : (
				<p className="text-muted m-0 px-4 py-3 text-[13px]">
					The test declares no thresholds, so only the baseline comparison judges this run.
				</p>
			)}
		</section>
	);
}

const CHECK_LIMIT = 8;

// k6 checks: failing ones first, the passing ones folded into a count past the limit.
function ChecksPanel({ checks }: { checks: Array<TCheck> }) {
	const [all, setAll] = useState(false);
	const failing = checks.filter(c => c.fails > 0).length;
	const shown = all ? checks : checks.slice(0, Math.max(CHECK_LIMIT, failing));
	return (
		<section className={PANEL}>
			<div className={PANEL_HEAD}>
				<h2 className="m-0 flex-1 text-[15px] font-semibold">k6 checks</h2>
				<span className={`text-[13px] ${failing ? 'text-risk font-semibold' : 'text-muted'}`}>
					{checks.length
						? `${failing ? `${failing} failing` : 'All passed'} · ${checks.length} checks`
						: 'None'}
				</span>
			</div>
			{checks.length ? (
				<>
					<table className="tabular w-full border-collapse text-[14px]">
						<tbody>
							{shown.map(c => {
								const total = c.passes + c.fails;
								return (
									<tr className="border-line border-b last:border-b-0" key={c.name}>
										<td className="px-4 py-2">{c.name}</td>
										<td className="text-muted px-2 py-2 text-right text-[13px]">
											{fmtCount(c.passes)} / {fmtCount(total)}
										</td>
										<td className="w-24 px-4 py-2">
											<Verdict ok={c.fails === 0} />
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
					{shown.length < checks.length && (
						<button
							className="text-accent px-4 py-2.5 text-[13px] font-semibold hover:underline"
							onClick={() => setAll(true)}
							type="button"
						>
							Show all {checks.length} checks
						</button>
					)}
				</>
			) : (
				<p className="text-muted m-0 px-4 py-3 text-[13px]">The test runs no checks.</p>
			)}
		</section>
	);
}

const Verdict = ({ ok }: { ok: boolean }) =>
	ok ? (
		<span className="text-muted flex items-center gap-1 text-[13px]">
			<CheckIcon />
			Pass
		</span>
	) : (
		<span className="text-risk flex items-center gap-1 text-[13px] font-semibold">
			<FailIcon />
			Fail
		</span>
	);

const Shell = ({ children }: { children: ReactNode }) => (
	<div className="max-w-[1280px] p-6">{children}</div>
);

const NOTICE_LOOK = {
	info: 'bg-subtle border-line text-muted',
	risk: 'border-risk-line bg-risk-bg text-risk',
	warn: 'border-warn-line bg-warn-bg text-warn'
};

function Notice({
	action,
	children,
	tone
}: {
	action?: ReactNode;
	children: ReactNode;
	tone: 'info' | 'warn' | 'risk';
}) {
	const look = NOTICE_LOOK[tone];
	return (
		<div
			className={`flex items-center gap-3 rounded-[2px] border px-3.5 py-2.5 ${look}`}
			role={tone === 'info' ? undefined : 'status'}
		>
			{tone === 'info' ? <FlagIcon /> : <TrendIcon />}
			<span className="flex-1">{children}</span>
			{action && <span className="flex gap-2">{action}</span>}
		</div>
	);
}

function Kpi({
	label,
	risk,
	sub,
	value
}: {
	label: string;
	risk?: boolean;
	sub?: string;
	value: string;
}) {
	return (
		<div className="border-line min-w-0 border-l px-5 first:border-l-0 first:pl-0">
			<dt className="text-muted text-[13px]">{label}</dt>
			<dd
				className={`tabular mt-1 text-[28px] leading-tight font-semibold ${risk ? 'text-risk' : ''}`}
			>
				{value}
			</dd>
			{sub && (
				<dd className="text-muted mt-1 truncate text-[13px]" title={sub}>
					{sub}
				</dd>
			)}
		</div>
	);
}

type TBarRow = TRow<{ failPct: number; p50: number; p95: number }> & {
	key: string;
	method: string;
	name: string;
	onOpen?: () => void;
	tag?: string;
};

function BarTable({
	back,
	comparison,
	footer,
	lead,
	rows,
	self,
	title
}: {
	back?: () => void;
	comparison?: TComparison;
	footer?: ReactNode;
	lead: string;
	rows: Array<TBarRow>;
	self: boolean;
	title: string;
}) {
	const scale = scaleOf(rows);
	const pct = (ms: number) => `${(ms / scale.max) * 100}%`;
	// Keep the first and last axis labels inside the bar column.
	const tickShift = (i: number, t: number) => {
		if (i === 0) {
			return '';
		}
		if (t === scale.max) {
			return '-translate-x-full';
		}
		return '-translate-x-1/2';
	};
	const th = 'py-2 px-2 font-semibold text-[13px] text-muted';
	return (
		<section>
			<div className="mb-2 flex items-center gap-3">
				{back && (
					<Button aria-label="Back to all screens" onClick={back}>
						{'<- All screens'}
					</Button>
				)}
				<h2 className="flex-1 text-[15px] font-semibold">{title}</h2>
				<span className="text-muted flex items-center gap-4 text-[12px]">
					<span className="flex items-center gap-1.5">
						<span className="bg-accent/25 inline-block h-2 w-4" />
						p95 this run
					</span>
					{comparison && (
						<span className="flex items-center gap-1.5">
							<span className="bg-fg inline-block h-3 w-0.5" />
							{comparison.picked ? `#${comparison.buildNumber}` : 'baseline'} p95
						</span>
					)}
				</span>
			</div>
			<table className="tabular w-full border-collapse text-[14px]">
				<thead>
					<tr className="border-line border-b text-left">
						<th className={`${th} w-12`}>
							<span className="sr-only">Method</span>
						</th>
						<th className={th}>{lead}</th>
						<th className={`${th} w-16 text-right`}>Fail</th>
						<th className={`${th} w-20 text-right`}>p50</th>
						<th aria-label="p95 bar" className={`${th} w-[30%] text-[12px] font-normal`}>
							<div className="relative h-4">
								{scale.ticks.map((t, i) => (
									<span
										className={`absolute top-0 whitespace-nowrap ${tickShift(i, t)}`}
										key={t}
										style={{ left: pct(t) }}
									>
										{fmtTick(t, scale.max)}
									</span>
								))}
							</div>
						</th>
						<th className={`${th} w-20 text-right`}>p95</th>
						<th className={`${th} w-20 text-right`}>
							{comparison?.picked ? `#${comparison.buildNumber}` : 'Baseline'}
						</th>
						<th className={`${th} w-32 text-right`}>Δ</th>
						<th className={`${th} w-32`}>Status</th>
					</tr>
				</thead>
				<tbody>
					{rows.map(r => {
						const bad = r.status === 'regressed' || r.status === 'failing';
						return (
							<tr className="border-line hover:bg-subtle border-b" key={r.key}>
								<td className="text-muted px-2 py-2 font-mono text-[12px]">{r.method}</td>
								<td className="px-2 py-2">
									{r.onOpen ? (
										<button
											className="text-accent text-left hover:underline"
											onClick={r.onOpen}
											type="button"
										>
											{r.name}
										</button>
									) : (
										<span>{r.name}</span>
									)}
									<span className="text-muted ml-2 text-[12px]">{r.tag}</span>
								</td>
								<td
									className={`px-2 py-2 text-right ${r.status === 'failing' ? 'text-risk font-bold' : ''}`}
								>
									{fmtPct(r.item.failPct)}
								</td>
								<td className="px-2 py-2 text-right">{fmtMs(r.item.p50)}</td>
								<td className="px-2 py-2">
									<div className="relative h-3">
										<div
											className={`absolute inset-y-0 left-0 ${bad ? 'bg-risk/30' : 'bg-accent/25'}`}
											style={{ width: pct(r.item.p95) }}
										/>
										{r.base && (
											<div
												className="bg-fg absolute -inset-y-1 w-0.5"
												style={{ left: pct(r.base.p95) }}
											/>
										)}
									</div>
								</td>
								<td className="px-2 py-2 text-right font-semibold">{fmtMs(r.item.p95)}</td>
								<td className="text-muted px-2 py-2 text-right">
									{r.base ? fmtMs(r.base.p95) : '-'}
								</td>
								<td
									className={`px-2 py-2 text-right whitespace-nowrap ${r.status === 'regressed' ? 'text-risk font-bold' : 'text-muted'}`}
								>
									{self ? '-' : fmtDelta(r.item.p95, r.base?.p95)}
									{!self && fmtDeltaPct(r.item.p95, r.base?.p95) && (
										<span className="ml-1.5 text-[12px] font-normal">
											{fmtDeltaPct(r.item.p95, r.base?.p95)}
										</span>
									)}
								</td>
								<td className="px-2 py-2">
									<RowStatusCell hasComparison={!!comparison} status={r.status} />
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
			{footer}
		</section>
	);
}

function RowStatusCell({ hasComparison, status }: { hasComparison: boolean; status: TRowStatus }) {
	if (status === 'new') {
		return <StatusChip status={hasComparison ? 'new' : 'no-baseline'} />;
	}
	if (status === 'ok') {
		return (
			<span className="text-muted flex items-center gap-1 text-[13px]">
				<CheckIcon />
				Pass
			</span>
		);
	}
	return (
		<span className="text-risk flex items-center gap-1 text-[13px]">
			{status === 'failing' ? <FailIcon /> : <TrendIcon />}
			{status === 'failing' ? 'Failing' : 'Regressed'}
		</span>
	);
}

const svg = {
	'aria-hidden': true,
	fill: 'none',
	height: 14,
	stroke: 'currentColor',
	strokeWidth: 1.5,
	viewBox: '0 0 16 16',
	width: 14
} as const;
const CheckIcon = () => (
	<svg {...svg} className="text-ok">
		<path d="M3 8.5l3 3 7-7" />
	</svg>
);
const FailIcon = () => (
	<svg {...svg}>
		<circle cx="8" cy="8" r="6" />
		<path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
	</svg>
);
const TrendIcon = () => (
	<svg {...svg}>
		<path d="M1.5 12l4.5-4.5 3 3L14.5 5M10.5 5h4v4" />
	</svg>
);
const FlagIcon = () => (
	<svg {...svg}>
		<path d="M3.5 14.5V2M3.5 2.5h9l-2 3 2 3h-9" />
	</svg>
);
