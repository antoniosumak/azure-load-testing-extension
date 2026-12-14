import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import {
	ACCOUNTS,
	CAP_RATE,
	CAP_VUS,
	checkRun,
	FREE_RATE_MAX,
	HEAVY_TAG,
	PROFILES,
	SCOPE_KINDS,
	scopeLabel
} from '../../shared/contract.ts';
import type { TAccount, TProfile, TScopeKind } from '../../shared/contract.types.ts';
import { generateRunsQueryKey, generateTestsQueryKey } from '../data.queryKeys.ts';
import { currentUser, listTests, queueRun } from '../data.ts';
import type { TConfig } from '../data.types.ts';
import { Button } from '../ui/controls.tsx';
import { ACCOUNT_LABEL, defaultChecked, heavyReasons } from './logic.ts';
import { Dialog } from './parts.tsx';

function Segmented<T extends string>({
	legend,
	name,
	onChange,
	options,
	value
}: {
	legend: string;
	name: string;
	onChange: (v: T) => void;
	options: Array<[T, string]>;
	value: T;
}) {
	return (
		<fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
			<legend className="mb-2 text-sm font-semibold">{legend}</legend>
			<div className="inline-flex self-start">
				{options.map(([v, label]) => (
					<label
						className={`has-focus-visible:outline-accent -ml-px flex h-8 cursor-pointer items-center border px-4 text-[13px] first:ml-0 first:rounded-l-[2px] last:rounded-r-[2px] has-focus-visible:outline-2 ${v === value ? 'bg-accent border-accent z-10 font-semibold text-white' : 'border-line-strong hover:bg-subtle'}`}
						key={v}
					>
						<input
							checked={v === value}
							className="sr-only"
							name={name}
							onChange={() => onChange(v)}
							type="radio"
							value={v}
						/>
						{label}
					</label>
				))}
			</div>
		</fieldset>
	);
}

function NumberField({
	label,
	note,
	onChange,
	unit,
	value
}: {
	label: string;
	note: string;
	onChange: (v: string) => void;
	unit: string;
	value: string;
}) {
	return (
		<label className="flex flex-col gap-1.5">
			<span className="text-sm font-semibold">{label}</span>
			<span className="text-muted flex items-center gap-2 text-[13px]">
				<input
					className="border-line-strong bg-card text-fg tabular h-8 w-24 rounded-[2px] border px-2"
					inputMode="numeric"
					min={1}
					onChange={e => onChange(e.target.value)}
					type="number"
					value={value}
				/>
				{unit}
			</span>
			<span className="text-muted text-xs">{note}</span>
		</label>
	);
}

export function StartRun({
	config,
	environments,
	onClose,
	onQueued
}: {
	config: TConfig;
	environments: Array<string>;
	onClose: () => void;
	onQueued: (buildId: number) => void;
}) {
	const [pickedEnv, setEnv] = useState('');
	const [kind, setKind] = useState<TScopeKind>('screen');
	const [target, setTarget] = useState('');
	const [profile, setProfile] = useState<TProfile>('smoke');
	const [accounts, setAccounts] = useState<Array<TAccount>>(['admin']);
	const [rate, setRate] = useState('12');
	const [vus, setVus] = useState('10');
	const [windowAgreed, setWindowAgreed] = useState(false);
	const { definitionId } = config;
	const tests = useQuery({
		queryFn: definitionId === undefined ? skipToken : () => listTests(definitionId),
		queryKey: generateTestsQueryKey(definitionId)
	});
	const queryClient = useQueryClient();
	const queue = useMutation({
		mutationFn: queueRun,
		onSuccess: build => {
			onQueued(build.id);
			return queryClient.invalidateQueries({ queryKey: generateRunsQueryKey() });
		}
	});

	const needsTarget = kind === 'screen' || kind === 'workflow';
	const names =
		tests.data &&
		(kind === 'workflow'
			? defaultChecked(config.workflows, tests.data.workflows)
			: defaultChecked(config.screens, tests.data.screens));
	const picked = names?.includes(target) ? target : (names?.[0] ?? '');
	const scope = needsTarget ? `${kind}:${picked}` : kind;
	const env = environments.includes(pickedEnv) ? pickedEnv : (environments[0] ?? '');
	const req = { accounts, env, profile, rate: Number(rate), scope, vus: Number(vus), windowAgreed };
	const check = checkRun(req);
	const reasons = heavyReasons(req);
	const blocking = check.heavy && !windowAgreed ? undefined : check.error;

	return (
		<Dialog
			footer={
				<>
					<Button onClick={onClose}>Cancel</Button>
					<Button
						disabled={!!check.error || queue.isPending}
						onClick={() => queue.mutate(req)}
						primary
					>
						{queue.isPending ? 'Queuing...' : '▷ Queue run'}
					</Button>
				</>
			}
			onClose={onClose}
			title="Start a load test run"
		>
			{environments.length ? (
				<Segmented
					legend="Environment"
					name="env"
					onChange={setEnv}
					options={environments.map(e => [e, e])}
					value={env}
				/>
			) : (
				<fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
					<legend className="mb-2 text-sm font-semibold">Environment</legend>
					<p className="text-muted m-0 text-[13px]">
						No environments are set up for this project, and no run has one yet.
					</p>
				</fieldset>
			)}
			<Segmented
				legend="What to run"
				name="scope"
				onChange={setKind}
				options={SCOPE_KINDS.map(k => [k, scopeLabel(k)])}
				value={kind}
			/>
			{needsTarget && (
				<label className="flex flex-col gap-1.5 text-sm font-semibold">
					{kind === 'screen' ? 'Screen' : 'Workflow'}
					{names?.length ? (
						<select
							className="border-line-strong bg-card text-fg h-8 w-80 rounded-[2px] border px-2 text-[13px] font-normal"
							onChange={e => setTarget(e.target.value)}
							value={picked}
						>
							{names.map(n => (
								<option key={n} value={n}>
									{scopeLabel(`${kind}:${n}`)}
								</option>
							))}
						</select>
					) : (
						<span className="text-muted text-[13px] font-normal">
							{tests.isPending && 'Loading tests from the repo...'}
							{tests.isError && `Could not list the tests in the repo: ${tests.error.message}`}
							{tests.isSuccess &&
								(tests.data[kind === 'screen' ? 'screens' : 'workflows'].length
									? `No ${kind} is checked in Settings.`
									: `No ${kind === 'screen' ? 'screen tests (tests/*.k6.ts)' : 'workflow tests (tests/workflows/*.k6.ts)'} on the pipeline's default branch.`)}
						</span>
					)}
				</label>
			)}
			<Segmented
				legend="Profile"
				name="profile"
				onChange={setProfile}
				options={PROFILES.map(p => [p, p])}
				value={profile}
			/>
			<fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
				<legend className="mb-2 text-sm font-semibold">Accounts</legend>
				<div className="flex gap-6">
					{ACCOUNTS.map(a => (
						<label className="flex cursor-pointer items-center gap-2 text-[13px]" key={a}>
							<input
								checked={accounts.includes(a)}
								className="accent-accent size-4"
								onChange={e =>
									setAccounts(p =>
										e.target.checked
											? ACCOUNTS.filter(x => x === a || p.includes(x))
											: p.filter(x => x !== a)
									)
								}
								type="checkbox"
							/>
							{ACCOUNT_LABEL[a]}
						</label>
					))}
				</div>
			</fieldset>
			<div className="flex gap-10">
				<NumberField
					label="Rate"
					note={`Free up to ${FREE_RATE_MAX}/min. Hard cap ${CAP_RATE}/min.`}
					onChange={setRate}
					unit="screen loads per minute"
					value={rate}
				/>
				<NumberField
					label="VUs"
					note={`Used by the load profile. Hard cap ${CAP_VUS}.`}
					onChange={setVus}
					unit="virtual users"
					value={vus}
				/>
			</div>

			{check.heavy && (
				<div
					className="border-warn-line bg-warn-bg flex flex-col gap-2.5 rounded-[4px] border px-4 py-3 text-[13px] leading-[1.5]"
					role="status"
				>
					<p className="text-warn m-0 font-semibold">⚠ This is a heavy run on {env}</p>
					<p className="m-0">
						{reasons.join(' ')} Heavy runs need a time window agreed with the API owner. The run is
						tagged <code className="font-mono">{HEAVY_TAG}</code> with your name ({currentUser()}).
					</p>
					<label className="flex cursor-pointer items-center gap-2 font-semibold">
						<input
							checked={windowAgreed}
							className="accent-accent size-4"
							onChange={e => setWindowAgreed(e.target.checked)}
							type="checkbox"
						/>
						A time window is agreed with the API owner for this run
					</label>
				</div>
			)}
			{blocking && (
				<p className="text-risk m-0 text-[13px]" role="alert">
					{blocking}
				</p>
			)}
			{queue.isError && (
				<p className="text-risk m-0 text-[13px]" role="alert">
					Could not queue the run: {queue.error.message}
				</p>
			)}
		</Dialog>
	);
}
