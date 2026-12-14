import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

// `['x'] as const` and `['x'] satisfies QueryKey` are still inline arrays.
const unwrapTs = (node: ESTree.Node): ESTree.Node =>
	node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression'
		? unwrapTs(node.expression)
		: node;

const isQueryKey = (key: ESTree.Node) =>
	(key.type === 'Identifier' && key.name === 'queryKey') ||
	(key.type === 'Literal' && key.value === 'queryKey');

/** A queryKey written inline drifts from the invalidation and test that must match it. */
export const noInlineQueryKeyRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow inline array literals as queryKey.' },
		messages: {
			inline:
				'Do not write the queryKey inline. Use the Orval key getter, or a `generate{Name}QueryKey` from `{feature}.queryKeys.ts` (see dashboard.queryKeys.ts).'
		}
	},
	create(context) {
		const file = normalizePath(context.filename);
		if (file.endsWith('.queryKeys.ts') || isTestFile(file)) return {};

		return {
			Property(node) {
				if (isQueryKey(node.key) && unwrapTs(node.value).type === 'ArrayExpression') {
					context.report({ node: node.value, messageId: 'inline' });
				}
			}
		};
	}
});
