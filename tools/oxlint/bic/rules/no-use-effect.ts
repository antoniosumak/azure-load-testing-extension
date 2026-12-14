import { defineRule } from '@oxlint/plugins';

import { isTestFile, normalizePath } from '../paths.ts';

// The two sanctioned wrappers are the only place allowed to call useEffect.
const isEffectWrapper = (filename: string) =>
	/\/src\/shared\/hooks\/(useMountEffect|useEffectOnChange)\.tsx?$/.test(normalizePath(filename));

/** Effects that copy query data into state or forms are the bug reviewers keep flagging. */
export const noUseEffectRule = defineRule({
	meta: {
		type: 'problem',
		docs: {
			description: 'Disallow useEffect outside the useMountEffect/useEffectOnChange wrappers.'
		},
		messages: {
			effect:
				'Do not use `useEffect`. Derive state inline or with `useMemo`, fetch with Orval hooks, react to user actions in handlers, reset with `key={id}`. For mount-only sync use `useMountEffect` (@hooks/useMountEffect); for a keyed re-sync use `useEffectOnChange` (@hooks/useEffectOnChange).'
		}
	},
	create(context) {
		if (isTestFile(context.filename) || isEffectWrapper(context.filename)) return {};
		return {
			ImportDeclaration(node) {
				if (node.source.value !== 'react') return;
				for (const specifier of node.specifiers) {
					if (
						specifier.type === 'ImportSpecifier' &&
						specifier.imported.type === 'Identifier' &&
						specifier.imported.name === 'useEffect'
					) {
						context.report({ node: specifier, messageId: 'effect' });
					}
				}
			},
			// `React.useEffect(...)`.
			MemberExpression(node) {
				if (
					node.object.type === 'Identifier' &&
					node.object.name === 'React' &&
					!node.computed &&
					node.property.type === 'Identifier' &&
					node.property.name === 'useEffect'
				) {
					context.report({ node, messageId: 'effect' });
				}
			}
		};
	}
});
