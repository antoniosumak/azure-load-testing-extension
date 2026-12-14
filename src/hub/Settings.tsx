import type { UseQueryResult } from '@tanstack/react-query';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useState } from 'react';

import { scopeLabel } from '../../shared/contract.ts';
import type { TRunIndexEntry } from '../../shared/contract.types.ts';
import { yamlDir } from '../ado/map.ts';
import type { TTestCatalog } from '../ado/map.types.ts';
import {
	generateEnvironmentsQueryKey,
	generatePipelinesQueryKey,
	generateTestsQueryKey
} from '../data.queryKeys.ts';
import { listEnvironments, listPipelines, listTests, navigate, setConfig } from '../data.ts';
import type { TConfig, TPipelineEnvironments } from '../data.types.ts';
import { Button } from '../ui/controls.tsx';
import { changeNote, defaultChecked, fmtDay, runStats, startEnvironments } from './logic.ts';

const LINK = 'text-accent hover:underline';

function Group({ children, note, title }: { children: ReactNode; note: string; title: string }) {
	return (
		<section className="flex flex-col gap-3">
			<div className="flex flex-col gap-1">
				<h2 className="m-0 text-[15px] font-semibold">{title}</h2>
				<p className="text-muted m-0">{note}</p>
			</div>
			{children}
		</section>
	);
}

function StateNote({
	children,
	icon,
	tone = 'text-muted'
}: {
	children: ReactNode;
	icon: string;
	tone?: string;
}) {
	return (
		<div className="border-line flex gap-2 rounded-[2px] border p-3">
			<span aria-hidden className={tone}>
				{icon}
			</span>
			<div className="text-muted flex flex-col gap-2">{children}</div>
		</div>
	);
}

type TStats = Map<string, { count: number; last: string }>;
type TListKey = 'environments' | 'screens' | 'workflows';

const listLabel = (key: TListKey, v: string) =>
	key === 'environments' ? v : scopeLabel(`${key === 'screens' ? 'screen' : 'workflow'}:${v}`);

// The load-test pipeline and what Start run offers from it: env values and the screen and workflow tests.
// Used by first-run setup (no onDone) and the Settings page.
export function SettingsForm({
	onDone,
	runs,
	saved
}: {
	onDone?: () => void;
	runs: Array<TRunIndexEntry>;
	saved: TConfig;
}) {
	const queryClient = useQueryClient();
	const pipelines = useQuery({ queryFn: listPipelines, queryKey: generatePipelinesQueryKey() });
	const [pick, setPick] = useState(saved.definitionId);
	const [checked, setChecked] = useState<Partial<Record<TListKey, Array<string>>>>({});
	const envs = useQuery({
		queryFn: pick === undefined ? skipToken : () => listEnvironments(pick),
		queryKey: generateEnvironmentsQueryKey(pick)
	});
	const tests = useQuery({
		queryFn: pick === undefined ? skipToken : () => listTests(pick),
		queryKey: generateTestsQueryKey(pick)
	});
	const save = useMutation({
		mutationFn: setConfig,
		onSuccess: async () => {
			await queryClient.invalidateQueries();
			onDone?.();
		}
	});

	const samePipeline = pick === saved.definitionId;
	const values = {
		environments: envs.data?.environments ?? [],
		screens: tests.data?.screens ?? [],
		workflows: tests.data?.workflows ?? []
	};
	const lists = (['environments', 'screens', 'workflows'] as const).map(key => {
		const base = defaultChecked(samePipeline ? saved[key] : undefined, values[key]);
		return { base, current: checked[key] ?? base, key };
	});
	const [environments, screens, workflows] = lists.map(l => l.current);
	const labelled = (pickList: (l: (typeof lists)[number]) => Array<string>) =>
		lists.flatMap(l => pickList(l).map(v => listLabel(l.key, v)));
	const pipelineName = pipelines.data?.find(p => p.id === pick)?.name;
	const note = saved.definitionId
		? changeNote({
				current: labelled(l => l.current),
				pipeline: samePipeline ? undefined : pipelineName,
				saved: labelled(l => l.base)
			})
		: undefined;
	const envStats = samePipeline ? runStats(runs, r => r.env) : new Map();
	const scopeStats = samePipeline ? runStats(runs, r => r.scope) : new Map();
	const testItems = (key: 'screens' | 'workflows') =>
		values[key].map(v => ({
			id: v,
			label: listLabel(key, v),
			stats: scopeStats.get(`${key === 'screens' ? 'screen' : 'workflow'}:${v}`)
		}));
	const testsDir = envs.data ? `${yamlDir(envs.data.yamlFilename).slice(1)}/tests` : 'tests';

	return (
		<div className="flex max-w-[592px] flex-col gap-10 text-sm">
			<Group note="The hub lists this pipeline's runs, and Start run queues it." title="Pipeline">
				{pipelines.isPending && <p className="text-muted m-0">Loading pipelines...</p>}
				{pipelines.isError && (
					<p className="text-risk m-0">Could not list the pipelines: {pipelines.error.message}</p>
				)}
				{pipelines.isSuccess && (
					<div className="border-line flex flex-col gap-2 rounded-[2px] border p-3">
						<select
							aria-label="Load test pipeline"
							className="border-line-strong bg-card h-8 rounded-[2px] border px-2"
							onChange={e => {
								setPick(Number(e.target.value));
								setChecked({});
							}}
							value={pick ?? ''}
						>
							<option disabled value="">
								Choose a pipeline
							</option>
							{pipelines.data.map(p => (
								<option key={p.id} value={p.id}>
									{p.name}
								</option>
							))}
						</select>
						{envs.data && (
							<p className="text-muted m-0 text-[13px]">
								<span className="text-fg font-mono">{envs.data.yamlFilename}</span> on{' '}
								{envs.data.branch}
							</p>
						)}
					</div>
				)}
			</Group>
			{!!pick && (
				<>
					<Group
						note="Start run offers the checked values of the pipeline's env parameter."
						title="Environments"
					>
						<EnvironmentList
							checked={environments}
							envs={envs}
							onChange={v => setChecked(c => ({ ...c, environments: v }))}
							runs={runs}
							saved={saved.environments}
							stats={envStats}
						/>
					</Group>
					{(['screens', 'workflows'] as const).map(key => (
						<Group
							key={key}
							note={`Start run offers the checked ${key === 'screens' ? 'screen' : 'workflow'} tests.`}
							title={key === 'screens' ? 'Screens' : 'Workflows'}
						>
							<TestList
								checked={key === 'screens' ? screens : workflows}
								dir={key === 'screens' ? testsDir : `${testsDir}/workflows`}
								items={testItems(key)}
								onChange={v => setChecked(c => ({ ...c, [key]: v }))}
								tests={tests}
							/>
						</Group>
					))}
				</>
			)}
			{save.isError && (
				<p className="text-risk m-0" role="alert">
					Could not save: {save.error.message}
				</p>
			)}
			<div className="flex items-center gap-2">
				<Button
					disabled={
						!pick || envs.isPending || tests.isPending || save.isPending || (samePipeline && !note)
					}
					onClick={() =>
						save.mutate({
							...saved,
							definitionId: pick,
							// A YAML that could not be read keeps the saved values rather than wiping them.
							environments: envs.data?.readError ? (saved.environments ?? []) : environments,
							screens,
							workflows
						})
					}
					primary
				>
					{save.isPending ? 'Saving...' : 'Save'}
				</Button>
				{onDone && <Button onClick={onDone}>Cancel</Button>}
				{note && (
					<span className="flex items-center gap-2 pl-2 text-[13px]">
						<span aria-hidden className="text-warn">
							●
						</span>
						{note}
					</span>
				)}
			</div>
		</div>
	);
}

function CheckList({
	checked,
	items,
	onChange
}: {
	checked: Array<string>;
	items: Array<{ id: string; label: string; stats?: { count: number; last: string } }>;
	onChange: (checked: Array<string>) => void;
}) {
	return (
		<ul className="border-line m-0 list-none rounded-[2px] border p-0">
			{items.map(({ id, label, stats: s }) => {
				const on = checked.includes(id);
				return (
					<li className="border-line border-b last:border-b-0" key={id}>
						<label className="flex h-11 cursor-pointer items-center gap-3 px-3">
							<input
								checked={on}
								className="accent-accent size-4"
								onChange={ev =>
									onChange(ev.target.checked ? [...checked, id] : checked.filter(x => x !== id))
								}
								type="checkbox"
							/>
							<span className={`flex-1 ${on ? '' : 'text-muted'}`}>{label}</span>
							<span className="text-muted tabular w-[72px] text-right">
								{s ? `${s.count} ${s.count === 1 ? 'run' : 'runs'}` : 'No runs'}
							</span>
							<span className="text-muted w-24">{s ? `last ${fmtDay(s.last)}` : ''}</span>
						</label>
					</li>
				);
			})}
		</ul>
	);
}

function TestList({
	checked,
	dir,
	items,
	onChange,
	tests
}: {
	checked: Array<string>;
	dir: string;
	items: Array<{ id: string; label: string; stats?: { count: number; last: string } }>;
	onChange: (checked: Array<string>) => void;
	tests: UseQueryResult<TTestCatalog>;
}) {
	if (tests.error) {
		return (
			<StateNote icon="⚠" tone="text-risk">
				Could not list the tests in the repo: {tests.error.message}
				<span>
					<Button onClick={() => tests.refetch()}>Retry</Button>
				</span>
			</StateNote>
		);
	}
	if (!tests.data) {
		return <StateNote icon="○">Reading the tests folder...</StateNote>;
	}
	if (!items.length) {
		return (
			<StateNote icon="ⓘ">
				No <span className="text-fg font-mono">*.k6.ts</span> files in{' '}
				<span className="text-fg font-mono">{dir}</span> on the default branch.
			</StateNote>
		);
	}
	return <CheckList checked={checked} items={items} onChange={onChange} />;
}

function EnvironmentList({
	checked,
	envs,
	onChange,
	runs,
	saved,
	stats
}: {
	checked: Array<string>;
	envs: UseQueryResult<TPipelineEnvironments>;
	onChange: (checked: Array<string>) => void;
	runs: Array<TRunIndexEntry>;
	saved: Array<string> | undefined;
	stats: TStats;
}) {
	const { data, error } = envs;
	if (error) {
		return (
			<StateNote icon="⚠" tone="text-risk">
				Could not read the pipeline: {error.message}
				<span>
					<Button onClick={() => envs.refetch()}>Retry</Button>
				</span>
			</StateNote>
		);
	}
	if (!data) {
		return <StateNote icon="○">Reading the pipeline&apos;s YAML file...</StateNote>;
	}
	if (data.readError) {
		const kept = saved?.length ? saved.join(' and ') : 'the environments earlier runs used';
		return (
			<StateNote icon="⚠" tone="text-risk">
				Could not read the pipeline&apos;s YAML file ({data.readError}). Start run keeps offering{' '}
				{saved?.length ? `the saved ${kept}` : kept}.
				<span className="flex items-center gap-3">
					<Button onClick={() => envs.refetch()}>Retry</Button>
					<button className={LINK} onClick={() => navigate(data.pipelineUrl)} type="button">
						Open the pipeline
					</button>
				</span>
			</StateNote>
		);
	}
	if (!data.environments.length) {
		const used = startEnvironments(undefined, runs).length;
		return (
			<StateNote icon="ⓘ">
				The env parameter lists no values. Start run offers the {used} environments earlier runs
				used.
				<button
					className={`${LINK} self-start`}
					onClick={() => navigate(data.fileUrl)}
					type="button"
				>
					Add values in the YAML file
				</button>
			</StateNote>
		);
	}
	return (
		<CheckList
			checked={checked}
			items={data.environments.map(e => ({ id: e, label: e, stats: stats.get(e) }))}
			onChange={onChange}
		/>
	);
}
