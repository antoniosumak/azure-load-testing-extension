import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

const accessorKeys = new Set(['accessorFn', 'accessorKey']);
const cellKeys = new Set(['cell', 'renderCell']);
const labelKeys = new Set(['header', 'id', 'key', 'label', 'name']);
// `render` only counts on a *Column type: `{ id, label, render }` objects are tab configs.
const typeRenderKeys = new Set(['cell', 'render', 'renderCell']);

const keyName = (key: ESTree.ObjectProperty['key']) => {
	if (key.type === 'Identifier') return key.name;
	if (key.type === 'Literal') return String(key.value);
	return undefined;
};

const isFunction = (node: ESTree.Node) =>
	node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression';

const isColumnShaped = (node: ESTree.ObjectExpression) => {
	let hasCell = false;
	let hasLabel = false;
	for (const property of node.properties) {
		if (property.type !== 'Property') continue;
		const name = keyName(property.key);
		if (!name) continue;
		if (accessorKeys.has(name)) return true;
		if (cellKeys.has(name) && isFunction(property.value)) hasCell = true;
		if (labelKeys.has(name)) hasLabel = true;
	}
	return hasCell && hasLabel;
};

const isColumnHelperCall = (node: ESTree.Node | undefined) =>
	node?.type === 'CallExpression' &&
	node.callee.type === 'MemberExpression' &&
	node.callee.object.type === 'Identifier' &&
	/helper$/i.test(node.callee.object.name);

/** TanStack Table is the only approved table engine; columns come from createColumnHelper. */
export const requireColumnHelperRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Require columnHelper for table columns.' },
		messages: {
			object:
				'Build table columns with `createColumnHelper<TRow>()` (`columnHelper.accessor/display/group`), not a hand-written column object.',
			type: 'Do not define a custom column type. Use TanStack `ColumnDef` built with `createColumnHelper<TRow>()`.'
		}
	},
	create(context) {
		if (isTestFile(normalizePath(context.filename))) return {};

		const checkMembers = (id: ESTree.BindingIdentifier, members: Array<ESTree.TSSignature>) => {
			if (!id.name.endsWith('Column')) return;
			const hasRenderMember = members.some(member => {
				if (member.type === 'TSMethodSignature') {
					return typeRenderKeys.has(keyName(member.key) ?? '');
				}
				return (
					member.type === 'TSPropertySignature' &&
					typeRenderKeys.has(keyName(member.key) ?? '') &&
					member.typeAnnotation?.typeAnnotation.type === 'TSFunctionType'
				);
			});
			if (hasRenderMember) context.report({ node: id, messageId: 'type' });
		};

		return {
			ObjectExpression(node) {
				if (!isColumnShaped(node)) return;
				if (isColumnHelperCall(context.sourceCode.getAncestors(node).at(-1))) return;
				context.report({ node, messageId: 'object' });
			},
			TSInterfaceDeclaration(node) {
				checkMembers(node.id, node.body.body);
			},
			TSTypeAliasDeclaration(node) {
				if (node.typeAnnotation.type === 'TSTypeLiteral') {
					checkMembers(node.id, node.typeAnnotation.members);
				}
			}
		};
	}
});
