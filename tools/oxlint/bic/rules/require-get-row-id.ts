import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

const rowStateKeys = new Set([
	'enableExpanding',
	'enableMultiRowSelection',
	'enableRowSelection',
	'expanded',
	'getExpandedRowModel',
	'getSubRows',
	'onExpandedChange',
	'onRowSelectionChange',
	'rowSelection'
]);

const keyName = (property: ESTree.ObjectProperty) => {
	if (property.key.type === 'Identifier') return property.key.name;
	if (property.key.type === 'Literal') return String(property.key.value);
	return undefined;
};

const stateObjectKeys = new Set(['initialState', 'state']);

/** Collects keys of the options object and its `state`/`initialState` objects; null when a spread hides keys. */
const optionKeys = (options: ESTree.ObjectExpression): Set<string> | null => {
	const keys = new Set<string>();
	for (const property of options.properties) {
		if (property.type === 'SpreadElement') return null;
		const name = keyName(property);
		if (!name) continue;
		keys.add(name);
		if (stateObjectKeys.has(name) && property.value.type === 'ObjectExpression') {
			const stateKeys = optionKeys(property.value);
			if (!stateKeys) return null;
			for (const stateKey of stateKeys) keys.add(stateKey);
		}
	}
	return keys;
};

/** Selection/expansion state keys rows by `row.id`; without `getRowId` that is the row index. */
export const requireGetRowIdRule = defineRule({
	meta: {
		type: 'problem',
		docs: { description: 'Require getRowId on TanStack tables with row selection or expansion.' },
		messages: {
			missing:
				'This table keeps selection/expansion state but has no `getRowId`, so state is keyed by row index and moves to another row when data is filtered or reordered. Add `getRowId: row => row.<stableId>`.'
		}
	},
	create(context) {
		return {
			CallExpression(node) {
				if (node.callee.type !== 'Identifier' || node.callee.name !== 'useReactTable') return;
				const [options] = node.arguments;
				if (options?.type !== 'ObjectExpression') return;
				const keys = optionKeys(options);
				if (!keys || keys.has('getRowId')) return;
				if ([...keys].some(key => rowStateKeys.has(key))) {
					context.report({ node, messageId: 'missing' });
				}
			}
		};
	}
});
