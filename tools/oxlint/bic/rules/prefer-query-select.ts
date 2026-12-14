import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

// ponytail: name heuristic — Orval query hooks are `useGet*`; feature wrappers that return
// query data under another hook name are not detected.
const isQueryHook = (callee: ESTree.Node) =>
	callee.type === 'Identifier' &&
	(/^use(Suspense|Infinite)?Query$/.test(callee.name) || /^useGet[A-Z]/.test(callee.name));

const isUseMemoCallback = (node: ESTree.Node, parent: ESTree.Node | undefined) =>
	parent?.type === 'CallExpression' &&
	parent.callee.type === 'Identifier' &&
	parent.callee.name === 'useMemo' &&
	parent.arguments[0] === node;

/** Reshaping query data belongs in the query's `select`, which also keeps it in the API hook. */
export const preferQuerySelectRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Require the query select option instead of useMemo over query data.' },
		messages: {
			useSelect:
				'This `useMemo` reshapes query data. Move the transform into the query `select` option (`query: { select }` on Orval hooks).'
		}
	},
	create(context) {
		// Binding positions, not names: a `data` in another component or a shadowing callback
		// parameter is a different variable.
		const dataBindings = new Set<number>();
		const queryBindings = new Set<number>();
		const reads: Array<{ binding: number | undefined; memo: ESTree.Node; viaQuery: boolean }> = [];

		const bindingOf = (node: ESTree.IdentifierReference) => {
			for (
				let scope: ReturnType<typeof context.sourceCode.getScope> | null =
					context.sourceCode.getScope(node);
				scope;
				scope = scope.upper
			) {
				const variable = scope.set.get(node.name);
				if (variable) return variable.identifiers[0]?.start;
			}
			return undefined;
		};

		return {
			VariableDeclarator(node) {
				if (node.init?.type !== 'CallExpression' || !isQueryHook(node.init.callee)) return;
				if (node.id.type === 'Identifier') {
					queryBindings.add(node.id.start);
					return;
				}
				if (node.id.type !== 'ObjectPattern') return;
				for (const property of node.id.properties) {
					if (
						property.type !== 'Property' ||
						property.key.type !== 'Identifier' ||
						property.key.name !== 'data'
					) {
						continue;
					}
					// `const { data = [] } = useGetX()` binds `data` through a default.
					const value =
						property.value.type === 'AssignmentPattern' ? property.value.left : property.value;
					if (value.type === 'Identifier') dataBindings.add(value.start);
				}
			},
			Identifier(node) {
				const ancestors = context.sourceCode.getAncestors(node);
				const parent = ancestors.at(-1);
				if (parent?.type === 'Property' && parent.key === node && !parent.shorthand) return;
				if (parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) {
					return;
				}
				const memoIndex = ancestors.findIndex((ancestor, index) =>
					isUseMemoCallback(ancestor, ancestors[index - 1])
				);
				if (memoIndex < 0) return;
				const viaQuery =
					parent?.type === 'MemberExpression' &&
					parent.object === node &&
					parent.property.type === 'Identifier' &&
					parent.property.name === 'data';
				reads.push({ binding: bindingOf(node), memo: ancestors[memoIndex - 1], viaQuery });
			},
			'Program:exit'() {
				const queriesByMemo = new Map<ESTree.Node, Set<number>>();
				for (const { binding, memo, viaQuery } of reads) {
					if (binding === undefined) continue;
					const isQueryData = viaQuery ? queryBindings.has(binding) : dataBindings.has(binding);
					if (!isQueryData) continue;
					queriesByMemo.set(memo, (queriesByMemo.get(memo) ?? new Set()).add(binding));
				}
				// A memo that combines two queries cannot move into either query's `select`.
				for (const [memo, queries] of queriesByMemo) {
					if (queries.size === 1) context.report({ node: memo, messageId: 'useSelect' });
				}
			}
		};
	}
});
