import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import {
	generateBaselinesQueryKey,
	generateCanQueueQueryKey,
	generateConfigQueryKey,
	generatePipelinesQueryKey,
	generateRouteQueryKey,
	generateRunsQueryKey
} from '../data.queryKeys.ts';
import {
	canQueue,
	getConfig,
	listBaselines,
	listPipelines,
	listRuns,
	readRoute,
	setConfig,
	writeRoute
} from '../data.ts';
import type { TConfig } from '../data.types.ts';
import { Button } from '../ui/controls.tsx';
import { RunView } from '../ui/RunView.tsx';
import { Baselines } from './Baselines.tsx';
import type { TOpen } from './HubApp.types.ts';
import { parseEnvironments, startEnvironments } from './logic.ts';
import { Runs } from './Runs.tsx';
import { StartRun } from './StartRun.tsx';
import { Trends } from './Trends.tsx';

const PIVOTS = [
	['runs', 'Runs'],
	['trends', 'Trends'],
	['baselines', 'Baselines']
] as const;
type TPivot = (typeof PIVOTS)[number][0];

export function HubApp() {
	const config = useQuery({ queryFn: getConfig, queryKey: generateConfigQueryKey() });
	const initialRoute = useQuery({ queryFn: readRoute, queryKey: generateRouteQueryKey() });
	// The hash this page navigated to; until the first navigation, the one the page was opened with.
	const [navigated, setNavigated] = useState<string>();
	const definitionId = config.data?.definitionId;
	const runs = useQuery({
		enabled: !!definitionId,
		queryFn: listRuns,
		queryKey: generateRunsQueryKey()
	});
	const baselines = useQuery({
		enabled: !!definitionId,
		queryFn: listBaselines,
		queryKey: generateBaselinesQueryKey()
	});
	const queue = useQuery({
		enabled: !!definitionId,
		queryFn: canQueue,
		queryKey: generateCanQueueQueryKey()
	});
	const [starting, setStarting] = useState(false);

	const go = (hash: string) => {
		setNavigated(hash);
		void writeRoute(hash);
	};
	const open: TOpen = (buildId, key) =>
		go(key ? `run=${buildId}&key=${encodeURIComponent(key)}` : `run=${buildId}`);

	if (config.isPending || (navigated === undefined && initialRoute.isPending)) {
		return <p className="text-muted p-6">Loading...</p>;
	}
	if (config.isError) {
		return (
			<p className="text-risk p-6">
				Could not load the Load tests settings: {config.error.message}
			</p>
		);
	}
	if (!definitionId) {
		return <Setup saved={config.data} />;
	}

	// A hash that could not be read opens the hub on its default view.
	const route = new URLSearchParams(navigated ?? initialRoute.data?.replace(/^#/, ''));
	const runId = Number(route.get('run'));
	if (runId) {
		const entry = runs.data?.find(r => r.buildId === runId);
		return (
			<div className="flex flex-col gap-4 px-8 pt-5 pb-10">
				<nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[13px]">
					<button className="text-accent hover:underline" onClick={() => go('')} type="button">
						Load tests
					</button>
					<span aria-hidden className="text-faint">
						›
					</span>
					<span aria-current="page" className="tabular font-semibold">
						#{entry?.buildNumber ?? runId}
					</span>
				</nav>
				<RunView buildId={runId} inHub />
			</div>
		);
	}

	let queueBlock: string | undefined;
	if (queue.isPending) {
		queueBlock = 'Checking your permissions...';
	} else if (queue.isError) {
		queueBlock = `Could not check your permissions: ${queue.error.message}`;
	} else if (!queue.data) {
		queueBlock = 'You need Queue builds permission on the load-test pipeline';
	}

	const pivot: TPivot = PIVOTS.find(([id]) => id === route.get('pivot'))?.[0] ?? 'runs';
	const body = (() => {
		if (runs.isPending) {
			return <p className="text-muted">Loading runs...</p>;
		}
		if (runs.isError) {
			return <p className="text-risk">Could not load the runs: {runs.error.message}</p>;
		}
		if (pivot === 'runs') {
			return <Runs open={open} runs={runs.data} />;
		}
		if (pivot === 'trends') {
			return <Trends open={open} runs={runs.data} />;
		}
		if (baselines.isPending) {
			return <p className="text-muted">Loading baselines...</p>;
		}
		if (baselines.isError) {
			return <p className="text-risk">Could not load the baselines: {baselines.error.message}</p>;
		}
		return <Baselines baselines={baselines.data} open={open} runs={runs.data} />;
	})();

	return (
		<div className="flex flex-col px-8 pt-6 pb-10">
			<header className="flex items-start justify-between gap-6">
				<h1 className="m-0 text-[22px] font-semibold">Load tests</h1>
				<div className="flex items-center gap-3">
					{queueBlock && <span className="text-muted text-xs">{queueBlock}</span>}
					<Button disabled={!!queueBlock} onClick={() => setStarting(true)} primary>
						▷ Start run
					</Button>
				</div>
			</header>
			<div
				aria-label="Load tests views"
				className="border-line mt-4 flex gap-1 border-b"
				role="tablist"
			>
				{PIVOTS.map(([id, label]) => (
					<button
						aria-selected={pivot === id}
						className={`-mb-px h-10 border-b-2 px-3 text-sm ${pivot === id ? 'border-accent font-semibold' : 'text-muted hover:text-fg border-transparent'}`}
						key={id}
						onClick={() => go(id === 'runs' ? '' : `pivot=${id}`)}
						role="tab"
						type="button"
					>
						{label}
					</button>
				))}
			</div>
			<div className="pt-5" role="tabpanel">
				{body}
			</div>
			{starting && (
				<StartRun
					environments={startEnvironments(config.data.environments, runs.data ?? [])}
					onClose={() => setStarting(false)}
					onQueued={buildId => {
						setStarting(false);
						open(buildId);
					}}
				/>
			)}
		</div>
	);
}

function Setup({ saved }: { saved: TConfig }) {
	const queryClient = useQueryClient();
	const pipelines = useQuery({ queryFn: listPipelines, queryKey: generatePipelinesQueryKey() });
	const [pick, setPick] = useState(0);
	const [environments, setEnvironments] = useState(saved.environments?.join(', ') ?? '');
	const save = useMutation({
		mutationFn: setConfig,
		onSuccess: () => queryClient.invalidateQueries({ queryKey: generateConfigQueryKey() })
	});

	return (
		<section className="flex max-w-[560px] flex-col gap-4 px-8 pt-6 pb-10">
			<h1 className="m-0 text-[22px] font-semibold">Set up Load tests</h1>
			<p className="text-muted m-0 text-[13px] leading-[1.5]">
				Pick the pipeline that runs the k6 load tests. The hub lists its runs, and Start run queues
				it. You only do this once for the project.
			</p>
			{pipelines.isPending && <p className="text-muted m-0">Loading pipelines...</p>}
			{pipelines.isError && (
				<p className="text-risk m-0">Could not list the pipelines: {pipelines.error.message}</p>
			)}
			{pipelines.isSuccess && (
				<label className="flex flex-col gap-1.5 text-[13px] font-semibold">
					Load test pipeline
					<select
						className="border-line-strong bg-card h-8 rounded-[2px] border px-2 font-normal"
						onChange={e => setPick(Number(e.target.value))}
						value={pick}
					>
						<option disabled value={0}>
							Choose a pipeline
						</option>
						{pipelines.data.map(p => (
							<option key={p.id} value={p.id}>
								{p.name}
							</option>
						))}
					</select>
				</label>
			)}
			<label className="flex flex-col gap-1.5 text-[13px] font-semibold">
				Environments
				<input
					className="border-line-strong bg-card h-8 rounded-[2px] border px-2 font-normal"
					onChange={e => setEnvironments(e.target.value)}
					placeholder="e.g. uat, staging"
					value={environments}
				/>
				<span className="text-muted text-xs font-normal">
					Comma-separated values of the pipeline&apos;s env parameter. Start run offers these.
				</span>
			</label>
			{save.isError && (
				<p className="text-risk m-0 text-[13px]" role="alert">
					Could not save: {save.error.message}
				</p>
			)}
			<div>
				<Button
					disabled={!pick || save.isPending}
					onClick={() =>
						save.mutate({
							...saved,
							definitionId: pick,
							environments: parseEnvironments(environments)
						})
					}
					primary
				>
					{save.isPending ? 'Saving...' : 'Save'}
				</Button>
			</div>
		</section>
	);
}
