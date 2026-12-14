import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

const columnHelperMethods = new Set(['accessor', 'display', 'group']);
// `header` alone is not enough: dialog and config objects carry one too.
const columnKeys = new Set(['accessorFn', 'accessorKey', 'cell']);
const columnHelperName = /columnhelper$/iu;
const metaInterfaces = new Set(['ColumnMeta', 'TableMeta']);

const keyName = (property: ESTree.Node) =>
	property.type === 'Property' && !property.computed && property.key.type === 'Identifier'
		? property.key.name
		: undefined;

/** `columnHelper.accessor(..., {})`, `columnHelper.display({})` or `useReactTable({})`. */
const isTableCall = (node: ESTree.Node | null | undefined) => {
	if (node?.type !== 'CallExpression') return false;
	const { callee } = node;
	if (callee.type === 'Identifier') return callee.name === 'useReactTable';
	return (
		callee.type === 'MemberExpression' &&
		callee.object.type === 'Identifier' &&
		columnHelperName.test(callee.object.name) &&
		callee.property.type === 'Identifier' &&
		columnHelperMethods.has(callee.property.name)
	);
};

/** `x.columnDef.meta` or `table.options.meta`; React Query's `query.options.meta` is not a table. */
const isMetaRead = (object: ESTree.Node) => {
	if (object.type !== 'MemberExpression' || object.property.type !== 'Identifier') return false;
	if (object.property.name === 'columnDef') return true;
	return (
		object.property.name === 'options' &&
		object.object.type === 'Identifier' &&
		object.object.name === 'table'
	);
};

/**
 * TanStack `meta` is being removed (reviewers: no feature state in table or column meta). Flags
 * `meta` on column defs and table options, reads of `columnDef.meta`/`options.meta`, and the
 * `ColumnMeta`/`TableMeta` augmentation. React Query `meta` (errorMessage) is not a table.
 */
export const noTableMetaRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow TanStack Table column and table `meta`.' },
		messages: {
			meta: 'TanStack Table `meta` is being removed. Pass the value through the column def, a cell prop or component state instead.'
		}
	},
	create(context) {
		return {
			MemberExpression(node) {
				const { object, property } = node;
				if (property.type === 'Identifier' && property.name === 'meta' && isMetaRead(object)) {
					context.report({ node, messageId: 'meta' });
				}
			},
			ObjectExpression(node) {
				const meta = node.properties.find(property => keyName(property) === 'meta');
				if (!meta) return;
				const isColumnDef = node.properties.some(property =>
					columnKeys.has(keyName(property) ?? '')
				);
				if (isColumnDef || isTableCall(node.parent)) {
					context.report({ node: meta, messageId: 'meta' });
				}
			},
			TSInterfaceDeclaration(node) {
				if (metaInterfaces.has(node.id.name)) context.report({ node: node.id, messageId: 'meta' });
			}
		};
	}
});
