import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

const sortMethods = new Set(['sort', 'toSorted']);

const paramKey = (node: ESTree.Node | undefined) =>
	node?.type === 'MemberExpression' &&
	!node.computed &&
	node.object.type === 'Identifier' &&
	node.property.type === 'Identifier'
		? { key: node.property.name, param: node.object.name }
		: undefined;

const comparedSides = (body: ESTree.Node) => {
	if (body.type === 'BinaryExpression' && body.operator === '-') return [body.left, body.right];
	if (
		body.type === 'CallExpression' &&
		body.callee.type === 'MemberExpression' &&
		body.callee.property.type === 'Identifier' &&
		body.callee.property.name === 'localeCompare' &&
		body.arguments.length === 1
	) {
		return [body.callee.object, body.arguments[0]];
	}
	return [];
};

/** `(a, b) => a.k - b.k` or `a.k.localeCompare(b.k)`, either order: the sorts sortData expresses. */
const isSingleKeyComparator = (comparator: ESTree.Node) => {
	if (comparator.type !== 'ArrowFunctionExpression' || comparator.params.length !== 2) return false;
	const [left, right] = comparedSides(comparator.body).map(paramKey);
	const params = new Set(
		comparator.params.map(param => (param.type === 'Identifier' ? param.name : ''))
	);
	return (
		!!left &&
		!!right &&
		left.key === right.key &&
		left.param !== right.param &&
		params.has(left.param) &&
		params.has(right.param)
	);
};

/** One sort helper: copies the array, sorts by key and direction, and compares strings by locale. */
export const preferSortDataRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: {
			description: 'Require sortData from @shared/utils/sortData instead of .sort()/.toSorted().'
		},
		messages: {
			useSortData:
				'Use `sortData(items, key, direction)` from `@shared/utils/sortData` instead of `.{{method}}()`.'
		}
	},
	create(context) {
		const file = normalizePath(context.filename);
		if (file.endsWith('/shared/utils/sortData.ts') || isTestFile(file)) return {};

		return {
			CallExpression(node) {
				const callee = node.callee;
				if (
					callee.type === 'MemberExpression' &&
					!callee.computed &&
					callee.property.type === 'Identifier' &&
					sortMethods.has(callee.property.name) &&
					// Derived-value and multi-key comparators have no sortData form.
					(node.arguments.length === 0 || isSingleKeyComparator(node.arguments[0]))
				) {
					context.report({
						node,
						messageId: 'useSortData',
						data: { method: callee.property.name }
					});
				}
			}
		};
	}
});
