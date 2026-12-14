import { defineRule } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

// Zod schema files keep their `z.infer` types next to the schema (see .claude/rules/frontend.md).
const allowedFile = /(\.types\.ts|\.d\.ts|schema\.ts)$/i;

/** Exported types live in `.types.ts` files, which keeps type-only imports free of import cycles. */
export const typesInTypesFileRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Require exported types and interfaces to live in a .types.ts file.' },
		messages: {
			move: 'Move exported type `{{name}}` to the feature `.types.ts` file. Type-only modules keep imports free of cycles.'
		}
	},
	create(context) {
		const file = normalizePath(context.filename);
		if (allowedFile.test(file) || isTestFile(file)) return {};

		return {
			ExportNamedDeclaration(node) {
				const declaration = node.declaration;
				if (
					declaration?.type === 'TSTypeAliasDeclaration' ||
					declaration?.type === 'TSInterfaceDeclaration'
				) {
					context.report({ node, messageId: 'move', data: { name: declaration.id.name } });
				}
			}
		};
	}
});
