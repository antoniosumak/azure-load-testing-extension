import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

import {
	SIGNATURE_NODE_TYPES,
	callerParameters,
	isCallerShaped,
	parameterAnnotation,
	type TSignatureNode
} from '../ownSignature.ts';

type TParameter = ESTree.ParamPattern;

const isBooleanType = (type: ESTree.TSType): boolean =>
	type.type === 'TSBooleanKeyword' ||
	(type.type === 'TSUnionType' && type.types.some(isBooleanType));

const isBooleanParameter = (parameter: TParameter) => {
	const annotation = parameterAnnotation(parameter);
	if (annotation) {
		return isBooleanType(annotation.typeAnnotation);
	}
	return (
		parameter.type === 'AssignmentPattern' &&
		parameter.right.type === 'Literal' &&
		typeof parameter.right.value === 'boolean'
	);
};

const parameterName = (parameter: TParameter) => {
	const target = parameter.type === 'AssignmentPattern' ? parameter.left : parameter;
	return target.type === 'Identifier' ? target.name : 'flag';
};

export const noBooleanParamRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: {
			description:
				'Disallow a positional boolean parameter next to other parameters; call sites read as `fn(x, true)`.'
		},
		messages: {
			positional:
				'Boolean parameter `{{name}}` reads as a bare `true`/`false` at the call site. Move the parameters into one object parameter.'
		}
	},
	create(context) {
		const check = (node: TSignatureNode) => {
			const parameters = callerParameters(node);
			if (parameters.length < 2 || isCallerShaped(node)) {
				return;
			}
			for (const parameter of parameters.filter(isBooleanParameter)) {
				context.report({
					node: parameter,
					messageId: 'positional',
					data: { name: parameterName(parameter) }
				});
			}
		};
		return Object.fromEntries(SIGNATURE_NODE_TYPES.map(type => [type, check]));
	}
});
