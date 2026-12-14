import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

/**
 * TanStack Table is the only approved table engine. A file that renders a table root but never
 * calls flexRender builds its rows and cells by hand.
 * ponytail: file-level; a second hand-rolled table next to a flexRender one passes. Check
 * flexRender per table subtree if that shows up in review.
 */
export const noHandrolledTableRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Require TanStack Table (flexRender) for every table.' },
		messages: {
			handrolled:
				'Hand-rolled table. TanStack Table is the only approved table engine: columns from `createColumnHelper`, table from `useReactTable`, cells via `flexRender` over `@bozic/ui/table` (or `EditableTable`).'
		}
	},
	create(context) {
		if (isTestFile(normalizePath(context.filename))) return {};

		// Raw <table>, plus the local name of `Table` from @bozic/ui/table (or legacy components/ui/table).
		const tableRoots = new Set(['table']);
		const roots: Array<ESTree.JSXOpeningElement> = [];
		let usesFlexRender = false;

		return {
			ImportDeclaration(node) {
				if (!node.source.value.endsWith('ui/table')) return;
				for (const specifier of node.specifiers) {
					if (
						specifier.type === 'ImportSpecifier' &&
						specifier.imported.type === 'Identifier' &&
						specifier.imported.name === 'Table'
					) {
						tableRoots.add(specifier.local.name);
					}
				}
			},
			// `useReactTable` with cells rendered by a child component that calls flexRender is TanStack too.
			Identifier(node) {
				if (node.name === 'flexRender' || node.name === 'useReactTable') usesFlexRender = true;
			},
			JSXOpeningElement(node) {
				if (node.name.type === 'JSXIdentifier' && tableRoots.has(node.name.name)) roots.push(node);
			},
			'Program:exit'() {
				if (usesFlexRender) return;
				for (const node of roots) context.report({ node, messageId: 'handrolled' });
			}
		};
	}
});
