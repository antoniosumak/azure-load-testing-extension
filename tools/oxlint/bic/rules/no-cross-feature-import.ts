import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { normalizePath } from '../paths.ts';

import { dirname, posix } from 'node:path';

const featureOf = (path: string) => /\/src\/features\/([^/]+)\//.exec(`${path}/`)?.[1];

// Features that form one product domain and may import each other
const FEATURE_GROUPS: Array<ReadonlySet<string>> = [
	new Set([
		'PlaybookPdf',
		'PlaybookTools',
		'Playbook_NEW_Quotes',
		'ProducerPortfolio',
		'ProducerPortfolio_New',
		'Quoting',
		'QuotingMode',
		'SelectedQuotes'
	])
];

const isSameGroup = (a: string, b: string) =>
	a === b || FEATURE_GROUPS.some(group => group.has(a) && group.has(b));

/** Features import only their own group and shared code; shared code imports no feature. */
export const noCrossFeatureImportRule = defineRule({
	meta: {
		type: 'problem',
		docs: {
			description: 'Disallow imports across feature boundaries and from shared into features.'
		},
		messages: {
			crossFeature:
				'`{{own}}` imports from feature `{{target}}`. Move the shared piece to `@shared/*`, or keep it inside `{{target}}`.',
			sharedImportsFeature:
				'Shared code imports from feature `{{target}}`. Move the piece to `@shared/*` so shared code stays feature-free.'
		}
	},
	create(context) {
		const file = normalizePath(context.filename);
		const isShared = file.includes('/src/shared/');
		const own = featureOf(file);
		if (!isShared && !own) return {};

		const check = (node: ESTree.Node, source: unknown) => {
			if (typeof source !== 'string') return;
			// tsconfig `"*": ["./*"]` makes `src/features/...` an alias of `@features/...`.
			let target = /^(?:@|src\/)features\/([^/]+)/.exec(source)?.[1];
			if (source.startsWith('.')) target = featureOf(posix.join(dirname(file), source));
			if (!target) return;
			if (isShared) {
				context.report({ node, messageId: 'sharedImportsFeature', data: { target } });
			} else if (!isSameGroup(own ?? '', target)) {
				context.report({ node, messageId: 'crossFeature', data: { own: own ?? '', target } });
			}
		};

		return {
			ExportAllDeclaration: node => check(node, node.source.value),
			ExportNamedDeclaration: node => node.source && check(node, node.source.value),
			ImportDeclaration: node => check(node, node.source.value),
			ImportExpression: node => node.source.type === 'Literal' && check(node, node.source.value)
		};
	}
});
