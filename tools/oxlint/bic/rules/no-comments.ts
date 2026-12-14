import { defineRule } from '@oxlint/plugins';

const directive =
	/^[\s/*!]*(oxlint-|eslint-|@ts-|@vitest-environment|<reference|prettier-ignore|oxfmt-ignore|(v8|c8|istanbul) ignore|[#@]__PURE__)/u;
const note = /^[\s/*!]*(SAFETY\s*:|ponytail:)/u;
const nextLineOnly = /^[ \t]*\r?\n[ \t]*$/u;

type TKind = 'denied' | 'directive' | 'note';

/**
 * Reports every comment except tool directives, `SAFETY:` and `ponytail:`. Off in oxlint.config.ts;
 * OXLINT_ALL_COMMENTS=1 turns it on so tools/oxlint/delete-comments.mts can list comments for
 * /delete-comment. A `//` line directly under a `SAFETY:`/`ponytail:` or reported `//` line
 * continues it: one report per block. A directive has no continuation.
 */
export const noCommentsRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: {
			description: 'List code comments other than tool directives, SAFETY: and ponytail:.'
		},
		messages: {
			comment: 'A code comment. /delete-comment reviews it.'
		}
	},
	create(context) {
		return {
			Program() {
				const { text } = context.sourceCode;
				let previous: { end: number; kind: TKind; ownLine: boolean; type: string } | undefined;
				for (const comment of context.sourceCode.getAllComments()) {
					const continued =
						comment.type === 'Line' &&
						previous?.type === 'Line' &&
						previous.ownLine &&
						previous.kind !== 'directive' &&
						nextLineOnly.test(text.slice(previous.end, comment.start))
							? previous.kind
							: undefined;
					const kind: TKind = directive.test(comment.value)
						? 'directive'
						: note.test(comment.value)
							? 'note'
							: (continued ?? 'denied');
					if (kind === 'denied' && !continued)
						context.report({ node: comment, messageId: 'comment' });
					const lineStart = text.lastIndexOf('\n', comment.start - 1) + 1;
					const ownLine = text.slice(lineStart, comment.start).trim() === '';
					previous = { end: comment.end, kind, ownLine, type: comment.type };
				}
			}
		};
	}
});
