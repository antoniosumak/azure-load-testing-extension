import { useState } from 'react';

import { scopeLabel } from '../../shared/contract.ts';
import type { TRunIndexEntry } from '../../shared/contract.types.ts';
import { StatusChip } from '../ui/controls.tsx';
import type { TOpen } from './HubApp.types.ts';
import {
	ACCOUNT_LABEL,
	entryKey,
	filterOptions,
	filterRuns,
	fmtCount,
	fmtMs,
	fmtPct,
	fmtWhen,
	newestFirst
} from './logic.ts';
import type { TRunFilter } from './logic.types.ts';
import { Pill } from './parts.tsx';

const TH = 'py-2 px-2 text-xs font-semibold text-muted border-b border-line';

export function Runs({ open, runs }: { open: TOpen; runs: Array<TRunIndexEntry> }) {
	const [f, setF] = useState<TRunFilter>({});
	const opts = filterOptions(runs);
	const shown = newestFirst(filterRuns(runs, f));
	const set = (k: keyof TRunFilter) => (v: string) => setF(p => ({ ...p, [k]: v || undefined }));

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap gap-2">
				<Pill label="Scope" onChange={set('scope')} options={opts.scope} value={f.scope ?? ''} />
				<Pill label="Environment" onChange={set('env')} options={opts.env} value={f.env ?? ''} />
				<Pill
					label="Account"
					onChange={set('account')}
					options={opts.account}
					value={f.account ?? ''}
				/>
				<Pill
					label="Profile"
					onChange={set('profile')}
					options={opts.profile}
					value={f.profile ?? ''}
				/>
				<Pill
					label="Result"
					onChange={set('status')}
					options={opts.status}
					value={f.status ?? ''}
				/>
			</div>
			{!shown.length ? (
				<p className="text-muted m-0 text-[13px]">
					{runs.length
						? 'No runs match these filters.'
						: 'No load test runs yet. Start one, or wait for the scheduled run.'}
				</p>
			) : (
				<table className="tabular w-full border-collapse text-[13px]">
					<thead>
						<tr className="text-left">
							<th className={TH}>Run</th>
							<th className={TH}>Scope</th>
							<th className={TH}>Environment</th>
							<th className={TH}>Account</th>
							<th className={TH}>Profile</th>
							<th className={TH}>Slowest endpoint</th>
							<th className={`${TH} text-right`}>Screen p95</th>
							<th className={`${TH} text-right`}>Fail rate</th>
							<th className={`${TH} text-right`}>Requests</th>
							<th className={TH}>Result</th>
							<th className={TH}>Started by</th>
						</tr>
					</thead>
					<tbody>
						{shown.map(r => (
							<tr
								className="hover:bg-subtle border-line cursor-pointer border-b"
								key={r.id}
								onClick={() => open(r.buildId, entryKey(r))}
							>
								<td className="px-2 py-2">
									<button
										className="text-accent font-semibold hover:underline"
										onClick={e => {
											e.stopPropagation();
											open(r.buildId, entryKey(r));
										}}
										type="button"
									>
										#{r.buildNumber}
									</button>
									<div className="text-muted text-xs">{fmtWhen(r.startedAt)}</div>
								</td>
								<td className="px-2 py-2">{scopeLabel(r.scope)}</td>
								<td className="px-2 py-2">{r.env}</td>
								<td className="px-2 py-2">{ACCOUNT_LABEL[r.account]}</td>
								<td className="px-2 py-2">{r.profile}</td>
								<td className="px-2 py-2">
									{r.slowest ? (
										<>
											{r.slowest.name}
											<div className="text-muted text-xs">{fmtMs(r.slowest.p95)}</div>
										</>
									) : (
										<span className="text-faint">-</span>
									)}
								</td>
								<td className="px-2 py-2 text-right">
									{r.screenP95 ? fmtMs(r.screenP95) : <span className="text-faint">-</span>}
								</td>
								<td
									className={`px-2 py-2 text-right ${r.failPct > 0 ? 'text-risk font-semibold' : ''}`}
								>
									{fmtPct(r.failPct)}
								</td>
								<td className="px-2 py-2 text-right">{fmtCount(r.requests)}</td>
								<td className="px-2 py-2">
									<StatusChip status={r.status} />
								</td>
								<td className="px-2 py-2">
									{r.requestedBy}
									{r.heavy && (
										<span className="text-warn bg-warn-bg ml-2 rounded-[2px] px-1.5 py-0.5 text-xs font-semibold">
											Heavy
										</span>
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
		</div>
	);
}
