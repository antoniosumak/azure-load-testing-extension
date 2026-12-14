import { defineRule } from '@oxlint/plugins';

/** Project naming rule: types carry a `T` prefix (`TProps`, `TProspectForm`). */
export const typePrefixRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Require a T prefix on type aliases and interfaces.' },
		messages: {
			prefix: 'Name type `{{name}}` with a `T` prefix, for example `T{{name}}`.'
		}
	},
	create(context) {
		// Global and module augmentations must keep the library's name (Window, ImportMeta, Register).
		if (context.filename.endsWith('.d.ts')) return {};
		const isAugmentation = (node: Parameters<typeof context.sourceCode.getAncestors>[0]) =>
			context.sourceCode
				.getAncestors(node)
				.some(
					ancestor =>
						ancestor.type === 'TSModuleDeclaration' || ancestor.type === 'TSGlobalDeclaration'
				);
		const check = (id: { name: string }, node: Parameters<typeof context.report>[0]['node']) => {
			if (!/^T[A-Z0-9]/.test(id.name) && !isAugmentation(node)) {
				context.report({ node, messageId: 'prefix', data: { name: id.name } });
			}
		};
		return {
			TSInterfaceDeclaration(node) {
				check(node.id, node.id);
			},
			TSTypeAliasDeclaration(node) {
				check(node.id, node.id);
			}
		};
	}
});
