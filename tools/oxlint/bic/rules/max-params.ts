import { defineRule } from '@oxlint/plugins';

import {
	SIGNATURE_NODE_TYPES,
	callerParameters,
	isCallerShaped,
	type TSignatureNode
} from '../ownSignature.ts';

const MAX_PARAMS = 2;

export const maxParamsRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: {
			description: `Allow at most ${MAX_PARAMS} positional parameters on functions we own.`
		},
		messages: {
			tooMany: `Function takes {{count}} parameters (max ${MAX_PARAMS}). Take one object parameter instead, so call sites name each argument.`
		}
	},
	create(context) {
		const check = (node: TSignatureNode) => {
			const count = callerParameters(node).length;
			if (count <= MAX_PARAMS || isCallerShaped(node)) {
				return;
			}
			context.report({ node, messageId: 'tooMany', data: { count: String(count) } });
		};
		return Object.fromEntries(SIGNATURE_NODE_TYPES.map(type => [type, check]));
	}
});
