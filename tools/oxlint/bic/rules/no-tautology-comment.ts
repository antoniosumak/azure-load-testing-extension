import { defineRule } from '@oxlint/plugins';

const directive =
	/^[\s/*!]*(oxlint-|eslint-|@ts-|@vitest-environment|<reference|prettier-ignore|oxfmt-ignore|(v8|c8|istanbul) ignore|[#@]__PURE__)/u;
const note = /^[\s/*!]*(SAFETY\s*:|ponytail:)/u;
const nextLineOnly = /^[ \t]*\r?\n[ \t]*$/u;
const maxWords = 6;
const stopwords = new Set(
	'a an and are as at be by for from if in into is it its of on or so than that the then this to was we were with'.split(
		' '
	)
);

const stem = (word: string) => {
	const stemmed = word.replace(/(ing|ed|es|s)$/u, '');
	return stemmed.length >= 3 ? stemmed : word;
};

const words = (text: string) =>
	(text.match(/[A-Za-z][A-Za-z0-9]*/gu) ?? [])
		.flatMap(token => token.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/u))
		.map(word => word.toLowerCase())
		.filter(word => word.length > 1 && !stopwords.has(word))
		.map(stem);

const lineAt = (text: string, index: number) => {
	const start = text.lastIndexOf('\n', index - 1) + 1;
	const end = text.indexOf('\n', index);
	return { end: end === -1 ? text.length : end, start };
};

/** The code a comment describes: the code before it on its line, else the next line with code. */
const describedCode = (text: string, start: number, end: number) => {
	const own = lineAt(text, start);
	const before = text.slice(own.start, start).replace(/[{\s]+$/u, '');
	if (before.trim() !== '') return before;
	let next = lineAt(text, end).end + 1;
	while (next < text.length) {
		const line = lineAt(text, next);
		const code = text.slice(line.start, line.end).trim();
		if (code !== '' && !code.startsWith('//') && !code.startsWith('/*') && !code.startsWith('*'))
			return code;
		next = line.end + 1;
	}
	return '';
};

/**
 * A short comment whose words all appear in the code it sits on restates that code. Consecutive
 * `//` lines count as one comment. Longer comments are skipped: they usually explain a why. `//`
 * lines directly under a `SAFETY:`/`ponytail:` note are part of the note, as in bic/no-comments.
 */
export const noTautologyCommentRule = defineRule({
	meta: {
		type: 'suggestion',
		docs: { description: 'Disallow comments that restate the code next to them.' },
		messages: {
			tautology:
				'The comment repeats the code. Delete it, or say why the code is this way if a reader would ask.'
		}
	},
	create(context) {
		return {
			Program() {
				const { text } = context.sourceCode;
				const comments = context.sourceCode.getAllComments();
				const blocks: Array<{
					comment: (typeof comments)[number];
					end: number;
					start: number;
					value: string;
				}> = [];
				let continuable = false;
				let noteEnd: number | undefined;
				for (const comment of comments) {
					const ownLine =
						text.slice(lineAt(text, comment.start).start, comment.start).trim() === '';
					const continuesNote =
						comment.type === 'Line' &&
						noteEnd !== undefined &&
						nextLineOnly.test(text.slice(noteEnd, comment.start));
					if (directive.test(comment.value) || note.test(comment.value) || continuesNote) {
						noteEnd =
							comment.type === 'Line' && ownLine && !directive.test(comment.value)
								? comment.end
								: undefined;
						continuable = false;
						continue;
					}
					noteEnd = undefined;
					const last = blocks.at(-1);
					if (
						comment.type === 'Line' &&
						continuable &&
						last &&
						nextLineOnly.test(text.slice(last.end, comment.start))
					) {
						last.end = comment.end;
						last.value += ` ${comment.value}`;
					} else {
						blocks.push({ comment, end: comment.end, start: comment.start, value: comment.value });
					}
					continuable = comment.type === 'Line' && ownLine;
				}
				for (const block of blocks) {
					const said = words(block.value);
					if (said.length === 0 || said.length > maxWords) continue;
					const code = new Set(words(describedCode(text, block.start, block.end)));
					if (said.filter(word => !code.has(word)).length <= (said.length >= 3 ? 1 : 0)) {
						context.report({ messageId: 'tautology', node: block.comment });
					}
				}
			}
		};
	}
});
