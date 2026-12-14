import { defineRule } from '@oxlint/plugins';

const ticketRef = /(^|[^\w&])#\d{4,}\b/;

/** Code comments explain why; the ticket link lives in the commit and PR, where it stays accurate. */
export const noTicketRefInCommentRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow ADO ticket references (#1234) in code comments.' },
		messages: {
			ticket:
				'Remove the ticket reference from the comment. Explain the reason in the comment; link the ticket in the commit or PR.'
		}
	},
	create(context) {
		return {
			Program() {
				for (const comment of context.sourceCode.getAllComments()) {
					if (ticketRef.test(comment.value)) {
						context.report({ node: comment, messageId: 'ticket' });
					}
				}
			}
		};
	}
});
