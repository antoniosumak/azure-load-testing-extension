import type { ESTree } from '@oxlint/plugins';

export type TSignatureNode =
	| ESTree.ArrowFunctionExpression
	| ESTree.Function
	| ESTree.TSFunctionType
	| ESTree.TSMethodSignature;

type TParameter = ESTree.ParamPattern;

export const SIGNATURE_NODE_TYPES = [
	'ArrowFunctionExpression',
	'FunctionDeclaration',
	'FunctionExpression',
	'TSDeclareFunction',
	'TSFunctionType',
	'TSMethodSignature'
] as const;

const MEMO_HOOKS = new Set(['useCallback']);

export const parameterAnnotation = (
	parameter: TParameter
): ESTree.TSTypeAnnotation | null | undefined => {
	if (parameter.type === 'TSParameterProperty') {
		return parameterAnnotation(parameter.parameter);
	}
	if (parameter.type === 'AssignmentPattern') {
		return parameter.typeAnnotation ?? parameter.left.typeAnnotation;
	}
	return parameter.typeAnnotation;
};

/** Params a caller passes, without the TypeScript `this` pseudo-parameter. */
export const callerParameters = (node: TSignatureNode): Array<TParameter> =>
	node.params.filter(parameter => !(parameter.type === 'Identifier' && parameter.name === 'this'));

const calleeName = (callee: ESTree.Node) => {
	if (callee.type === 'Identifier') {
		return callee.name;
	}
	if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') {
		return callee.property.name;
	}
	return undefined;
};

/**
 * True when the code that calls the function decides its parameter list, so it cannot be
 * reshaped: an inline callback argument (except useCallback), a JSX prop callback, an object
 * property callback, or a function typed only by context (no annotated parameter).
 */
// ponytail: object-property callbacks are all treated as library-shaped; our own handler maps
// escape the rule. Narrow by parent call if review shows such maps.
export const isCallerShaped = (node: TSignatureNode): boolean => {
	const { parent } = node;
	if (
		(parent.type === 'CallExpression' || parent.type === 'NewExpression') &&
		parent.callee !== node
	) {
		return !MEMO_HOOKS.has(calleeName(parent.callee) ?? '');
	}
	if (parent.type === 'JSXExpressionContainer' || parent.type === 'Property') {
		return true;
	}
	return callerParameters(node).every(parameter => !parameterAnnotation(parameter));
};
