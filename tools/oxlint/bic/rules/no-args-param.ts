import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

const argsType = /^T\w*Args$/u;

const listTypes = new Set(['Array', 'ReadonlyArray']);

const paramIdentifier = (param: ESTree.Node) => {
	if (param.type === 'Identifier') return param;
	if (param.type === 'AssignmentPattern' && param.left.type === 'Identifier') return param.left;
	return undefined;
};

/** `args: Array<string>` is a CLI or number list, not an object parameter. */
const isListType = (id: NonNullable<ReturnType<typeof paramIdentifier>>) => {
	const type = id.typeAnnotation?.typeAnnotation;
	if (!type) return false;
	if (type.type === 'TSArrayType' || type.type === 'TSTupleType') return true;
	if (type.type === 'TSTypeOperator') return type.typeAnnotation?.type === 'TSArrayType';
	return (
		type.type === 'TSTypeReference' &&
		type.typeName.type === 'Identifier' &&
		listTypes.has(type.typeName.name)
	);
};

/** Project naming rule (CLAUDE.md): a function's object parameter is `props`, its type `TProps`. */
export const noArgsParamRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Require `props`/`TProps` instead of `args`/`TArgs` for object params.' },
		messages: {
			param: 'Name the parameter `props`, or destructure it in the parameter list, not `args`.',
			type: 'Name type `{{name}}` `TProps` or `T{Name}Props`, not `*Args`.'
		}
	},
	create(context) {
		// A `...args` rest parameter is a list of call arguments, not an object parameter.
		const checkParams = (node: { params: Array<ESTree.Node> }) => {
			for (const param of node.params) {
				const id = paramIdentifier(param);
				if (id?.name === 'args' && !isListType(id))
					context.report({ node: param, messageId: 'param' });
			}
		};
		const checkType = (id: { name: string }, node: ESTree.Node) => {
			if (argsType.test(id.name)) {
				context.report({ node, messageId: 'type', data: { name: id.name } });
			}
		};
		return {
			ArrowFunctionExpression: checkParams,
			FunctionDeclaration: checkParams,
			FunctionExpression: checkParams,
			TSInterfaceDeclaration(node) {
				checkType(node.id, node.id);
			},
			TSTypeAliasDeclaration(node) {
				checkType(node.id, node.id);
			}
		};
	}
});
