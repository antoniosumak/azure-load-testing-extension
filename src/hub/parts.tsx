import { useRef, type ReactNode } from 'react';

import { useMountEffect } from '../shared/hooks/useMountEffect.ts';

export function Pill<T extends string>({
	all = true,
	label,
	onChange,
	options,
	value
}: {
	all?: boolean;
	label: string;
	onChange: (v: T | '') => void;
	options: Array<[T, string]>;
	value: T | '';
}) {
	return (
		<label className="border-line-strong text-muted focus-within:outline-accent inline-flex h-8 items-center gap-1.5 rounded-[2px] border pr-2 pl-3 text-[13px] focus-within:outline-2">
			{label}
			<select
				className="text-fg cursor-pointer bg-transparent font-semibold outline-none"
				// SAFETY: the only options are '' (All) and the values of `options`, which are T.
				onChange={e => onChange(e.target.value as T | '')}
				value={value}
			>
				{all && <option value="">All</option>}
				{options.map(([v, l]) => (
					<option key={v} value={v}>
						{l}
					</option>
				))}
			</select>
		</label>
	);
}

export function Dialog({
	children,
	footer,
	onClose,
	title
}: {
	children: ReactNode;
	footer: ReactNode;
	onClose: () => void;
	title: string;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useMountEffect(() => {
		ref.current?.showModal();
	});
	return (
		<dialog
			aria-label={title}
			className="bg-card text-fg m-auto w-[600px] max-w-[calc(100vw-32px)] rounded-[4px] shadow-xl backdrop:bg-black/40"
			onClose={onClose}
			ref={ref}
		>
			<header className="flex items-center justify-between px-6 pt-5 pb-3">
				<h2 className="m-0 text-xl font-semibold">{title}</h2>
				<button
					aria-label="Close"
					className="text-muted hover:bg-btn size-8 rounded-[2px] text-xl leading-none"
					onClick={() => ref.current?.close()}
					type="button"
				>
					×
				</button>
			</header>
			<div className="flex flex-col gap-5 px-6 pb-5">{children}</div>
			<footer className="border-line flex justify-end gap-2 border-t px-6 py-4">{footer}</footer>
		</dialog>
	);
}
