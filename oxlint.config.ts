import nkzw from '@nkzw/oxlint-config';
import { defineConfig } from 'oxlint';

// Brisk's lint set (BRISK/BIC apps/web/oxlint.config.ts and tools/oxlint), enforced as errors:
// this project has no legacy code, so there is no baseline and no warn-first adoption.
// Rules tied to the parts of BIC's stack this extension does not use (TanStack Table, react-hook-form,
// @bozic/ui, cn, features/) are left out.

const toError = (value: unknown) => (Array.isArray(value) ? ['error', ...value.slice(1)] : 'error');
const allErrors = (rules: Record<string, unknown> = {}) =>
	Object.fromEntries(
		Object.entries(rules).map(([rule, value]) => {
			const off = Array.isArray(value) ? value[0] === 'off' : value === 'off';
			return [rule, off ? value : toError(value)];
		})
	);

const enforcedRules: Record<string, unknown> = {
	'anti-slop/no-chained-type-assertions': 'error',
	'anti-slop/no-conditional-empty-object-spread': 'error',
	'anti-slop/no-known-value-widening': 'error',
	'anti-slop/no-module-mocking': 'error',
	'anti-slop/no-object-parameters': 'error',
	'anti-slop/no-reflect-apply': 'error',
	'anti-slop/no-reflect-get': 'error',
	'anti-slop/no-runtime-typeof': 'error',
	'anti-slop/no-shape-in-symbol-names': 'error',
	'anti-slop/no-unknown-parameters': 'error',
	'anti-slop/no-unknown-returns': 'error',
	'anti-slop/no-unknown-type-aliases': 'error',
	'anti-slop/no-unsafe-dictionary-type': 'error',
	'anti-slop/no-widen-then-assert': 'error',
	'anti-slop/require-safety-comment-for-type-assertion': 'error',
	'bic/max-params': 'error',
	'bic/no-args-param': 'error',
	'bic/no-await-catch': 'error',
	'bic/no-awaited-return-type': 'error',
	'bic/no-boolean-param': 'error',
	'bic/no-inline-query-key': 'error',
	'bic/no-isfetching-as-loading': 'error',
	'bic/no-queryclient-param': 'error',
	'bic/no-raw-date-parsing': 'error',
	'bic/no-sentinel-fallback': 'error',
	'bic/no-tautological-test': 'error',
	'bic/no-tautology-comment': 'error',
	'bic/no-ticket-ref-in-comment': 'error',
	'bic/no-toast-in-query-fn': 'error',
	'bic/no-typographic-unicode': 'error',
	'bic/no-unsafe-number-coercion': 'error',
	'bic/no-use-effect': 'error',
	'bic/prefer-query-select': 'error',
	'bic/type-prefix': 'error',
	'bic/types-in-types-file': 'error',
	eqeqeq: toError(nkzw.rules?.eqeqeq ?? 'error'),
	'jsx-a11y/click-events-have-key-events': 'error',
	'jsx-a11y/control-has-associated-label': 'error',
	'landmines/no-clipboard-read-text': 'error',
	'landmines/no-conditional-expect': 'error',
	'landmines/no-elapsed-time-bound': 'error',
	'landmines/no-fixed-sleep': 'error',
	'landmines/no-flake-masking': 'error',
	'landmines/no-imported-mutation': 'error',
	'landmines/no-parameter-branch': 'error',
	'landmines/no-silent-catch': 'error',
	'landmines/no-unsignaled-poll': 'error',
	'max-depth': ['error', 3],
	'no-nested-ternary': 'error',
	'no-shadow': 'error',
	'perfectionist/sort-objects': toError(nkzw.rules?.['perfectionist/sort-objects'] ?? 'error'),
	'react/exhaustive-deps': 'error',
	'react/jsx-boolean-value': 'error',
	'react/jsx-curly-brace-presence': 'error',
	'tanstack-query/exhaustive-deps': 'error',
	'tanstack-query/infinite-query-property-order': 'error',
	'tanstack-query/mutation-property-order': 'error',
	'tanstack-query/no-rest-destructuring': 'error',
	'tanstack-query/no-unstable-deps': 'error',
	'tanstack-query/no-void-query-fn': 'error',
	'tanstack-query/stable-query-client': 'error',
	'typescript/consistent-type-imports': 'error',
	'typescript/no-floating-promises': 'error',
	'typescript/no-unnecessary-type-assertion': 'error',
	'typescript/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
	'unicorn/prefer-global-this': 'error'
};

export default defineConfig({
	...nkzw,
	ignorePatterns: [...(nkzw.ignorePatterns ?? []), 'dist', 'out', 'tools/oxlint/**'],
	jsPlugins: [
		...(nkzw.jsPlugins ?? []),
		{ name: 'anti-slop', specifier: './tools/oxlint/anti-slop/index.ts' },
		{ name: 'bic', specifier: './tools/oxlint/bic/index.ts' },
		{ name: 'landmines', specifier: '@interfere/landmines' },
		{ name: 'tanstack-query', specifier: './tools/oxlint/tanstack-query/index.ts' }
	],
	overrides: [
		...(nkzw.overrides ?? []).map(override => ({ ...override, rules: allErrors(override.rules) })),
		{ files: ['shared/**', 'src/**', 'test/**'], rules: enforcedRules },
		// node:test's test() returns a promise the runner tracks; BIC's vitest test() returns void.
		{ files: ['test/**'], rules: { 'typescript/no-floating-promises': 'off' } }
	],
	plugins: [...(nkzw.plugins ?? []), 'jsx-a11y'],
	rules: {
		...allErrors(nkzw.rules),
		'react/react-in-jsx-scope': 'off'
	}
});
