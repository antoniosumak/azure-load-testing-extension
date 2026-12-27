import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';

import { resultKey, scopeLabel } from '../../shared/contract.ts';
import type { TBaseline, TRunIndexEntry } from '../../shared/contract.types.ts';
import { generateBaselinesQueryKey } from '../data.queryKeys.ts';
import { getBuild, loadResults, setBaseline } from '../data.ts';
import { Button, StatusChip } from '../ui/controls.tsx';
import type { TOpen } from './HubApp.types.ts';
import {
	ACCOUNT_LABEL,
	baselineCandidates,
	baselineRows,
	baselineSummary,
	fmtMs,
	fmtPct,
	fmtDay,
	fmtWhen
} from './logic.ts';
import type { TBaselineRow } from './logic.types.ts';
import { Dialog } from './parts.tsx';

const TH = 'py-2 px-2 text-xs font-semibold text-muted border-b border-line';
const rowLabel = (r: TBaselineRow) =>
	`${scopeLabel(r.scope)} · ${r.profile} · ${ACCOUNT_LABEL[r.account]} · ${r.env}`;

export function Baselines({
	baselines,
	open,
	runs
}: {
	baselines: Array<TBaseline>;
	open: TOpen;
	runs: Array<TRunIndexEntry>;
}) {
	const [promoting, setPromoting] = useState<TBaselineRow | null>(null);
	const rows = baselineRows(baselines, runs);

	return (
		<div className="flex flex-col gap-4">
			<p className="text-muted m-0 text-[13px] leading-[1.5]">
				Each run is compared with the baseline of its scope, profile, account and environment.
				Replacing a baseline keeps the old one in its history.
			</p>
			{!rows.length ? (
				<p className="text-muted m-0 text-[13px]">
					No runs yet, so there is nothing to set as a baseline.
				</p>
			) : (
				<table className="tabular w-full border-collapse text-[13px]">
					<thead>
						<tr className="text-left">
							<th className={TH}>Scope</th>
							<th className={TH}>Profile</th>
							<th className={TH}>Account</th>
							<th className={TH}>Environment</th>
							<th className={TH}>Baseline run</th>
							<th className={`${TH} text-right`}>Screen p95</th>
							<th className={TH}>Slowest endpoint</th>
							<th className={TH}>
								<span className="sr-only">Actions</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{rows.map(row => {
							const b = row.baseline;
							const sum = b && baselineSummary(b);
							const candidates = baselineCandidates(runs, row).length;
							return (
								<Fragment key={row.key}>
									<tr className={b?.history.length ? '' : 'border-line border-b'}>
										<td className="px-2 py-2.5 font-semibold">{scopeLabel(row.scope)}</td>
										<td className="px-2 py-2.5 font-semibold">{row.profile}</td>
										<td className="px-2 py-2.5">{ACCOUNT_LABEL[row.account]}</td>
										<td className="px-2 py-2.5">{row.env}</td>
										<td className="px-2 py-2.5">
											{b ? (
												<>
													<button
														className="text-accent font-semibold hover:underline"
														onClick={() => open(b.buildId, row.key)}
														type="button"
													>
														#{b.buildNumber}
													</button>
													<div className="text-muted text-xs">
														{b.setBy} · {fmtDay(b.setAt)}
													</div>
												</>
											) : (
												<span className="text-muted bg-btn rounded-[2px] px-2 py-0.5 text-xs font-semibold">
													No baseline
												</span>
											)}
										</td>
										<td className="px-2 py-2.5 text-right">
											{sum?.screenP95 ? (
												fmtMs(sum.screenP95)
											) : (
												<span className="text-faint">-</span>
											)}
										</td>
										<td className="px-2 py-2.5">
											{sum?.slowest ? (
												<>
													{sum.slowest.name}
													<div className="text-muted text-xs">{fmtMs(sum.slowest.p95)}</div>
												</>
											) : (
												<span className="text-faint">-</span>
											)}
										</td>
										<td className="px-2 py-2.5 text-right">
											<Button
												disabled={!candidates}
												onClick={() => setPromoting(row)}
												title={
													candidates
														? undefined
														: 'No other run with this scope, profile, account and environment'
												}
											>
												{b ? 'Replace...' : 'Set from a run...'}
											</Button>
										</td>
									</tr>
									{b && b.history.length > 0 && (
										<tr className="border-line border-b">
											<td className="px-2 pb-2.5" colSpan={8}>
												<ol
													aria-label={`Earlier baselines for ${rowLabel(row)}`}
													className="text-muted m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs"
												>
													<li className="font-semibold">History</li>
													{b.history.map(h => (
														<li key={`${h.buildId}.${h.setAt}`}>
															<button
																className="text-accent hover:underline"
																onClick={() => open(h.buildId, row.key)}
																type="button"
															>
																#{h.buildNumber}
															</button>{' '}
															set by {h.setBy} · {fmtDay(h.setAt)}
														</li>
													))}
												</ol>
											</td>
										</tr>
									)}
								</Fragment>
							);
						})}
					</tbody>
				</table>
			)}
			{promoting && <Promote onClose={() => setPromoting(null)} row={promoting} runs={runs} />}
		</div>
	);
}

export function Promote({
	onClose,
	row,
	runs
}: {
	onClose: () => void;
	row: TBaselineRow;
	runs: Array<TRunIndexEntry>;
}) {
	const queryClient = useQueryClient();
	const candidates = baselineCandidates(runs, row);
	const [pick, setPick] = useState(candidates[0]?.buildId);
	const chosen = candidates.find(c => c.buildId === pick);
	const promote = useMutation({
		mutationFn: async (run: TRunIndexEntry) => {
			const [build, results] = await Promise.all([getBuild(run.buildId), loadResults(run.buildId)]);
			const result = results.find(r => resultKey(r.meta) === row.key);
			if (!result) {
				throw new Error(
					`The results of #${run.buildNumber} are no longer attached to the build, so it cannot become a baseline.`
				);
			}
			return setBaseline(build, result);
		},
		onSuccess: () => {
			onClose();
			return queryClient.invalidateQueries({ queryKey: generateBaselinesQueryKey() });
		}
	});

	return (
		<Dialog
			footer={
				<>
					<Button onClick={onClose}>Cancel</Button>
					<Button
						disabled={!chosen || promote.isPending}
						onClick={() => chosen && promote.mutate(chosen)}
						primary
					>
						{promote.isPending ? 'Saving...' : 'Make baseline'}
					</Button>
				</>
			}
			onClose={onClose}
			title={row.baseline ? 'Replace baseline' : 'Set baseline'}
		>
			<fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
				<legend className="mb-2 text-sm font-semibold">Runs of {rowLabel(row)}</legend>
				<div className="flex max-h-[320px] flex-col overflow-auto">
					{candidates.map(c => (
						<label
							className={`tabular flex cursor-pointer items-center gap-3 rounded-[2px] px-2 py-2 text-[13px] ${c.buildId === pick ? 'bg-btn' : 'hover:bg-subtle'}`}
							key={c.id}
						>
							<input
								checked={c.buildId === pick}
								className="accent-accent"
								name="candidate"
								onChange={() => setPick(c.buildId)}
								type="radio"
							/>
							<span className="w-[110px] font-semibold">#{c.buildNumber}</span>
							<span className="text-muted w-[110px]">{fmtWhen(c.startedAt)}</span>
							<span className="w-[90px] text-right">{c.screenP95 ? fmtMs(c.screenP95) : '-'}</span>
							<span
								className={`w-[60px] text-right ${c.failPct > 0 ? 'text-risk font-semibold' : ''}`}
							>
								{fmtPct(c.failPct)}
							</span>
							<StatusChip status={c.status} />
						</label>
					))}
				</div>
			</fieldset>
			{chosen && (
				<p className="m-0 text-[13px] leading-[1.5]">
					Runs of {rowLabel(row)} will be compared with <strong>#{chosen.buildNumber}</strong>.
					{row.baseline && <> #{row.baseline.buildNumber} moves to the history.</>}
				</p>
			)}
			{promote.isError && (
				<p className="text-risk m-0 text-[13px]" role="alert">
					{promote.error.message}
				</p>
			)}
		</Dialog>
	);
}
