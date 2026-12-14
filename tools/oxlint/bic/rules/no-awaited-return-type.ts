import { defineRule } from '@oxlint/plugins';

const typeName = (node: { type: string; typeName?: { type: string; name?: string } }) =>
	node.type === 'TSTypeReference' && node.typeName?.type === 'Identifier'
		? node.typeName.name
		: undefined;

/** Orval already exports the response types; deriving them from the fetcher hides the source. */
export const noAwaitedReturnTypeRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow Awaited<ReturnType<...>>; use the Orval-generated type.' },
		messages: {
			orval: 'Use the Orval-generated type from `@shared/clients/`, not `Awaited<ReturnType<...>>`.'
		}
	},
	create(context) {
		return {
			TSTypeReference(node) {
				const inner = node.typeArguments?.params[0];
				if (typeName(node) === 'Awaited' && inner && typeName(inner) === 'ReturnType') {
					context.report({ node, messageId: 'orval' });
				}
			}
		};
	}
});
