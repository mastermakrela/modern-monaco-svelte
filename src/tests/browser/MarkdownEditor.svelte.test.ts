import { userEvent } from 'vitest/browser';
import { Workspace } from 'modern-monaco';
import { describe, expect, it, vi } from 'vitest';
import { renderHost, waitForEditor } from './fixtures/markdown-host.js';

describe('MarkdownEditor', () => {
	it('uses the markdown language and prose-friendly defaults', async () => {
		const { host } = await renderHost({ initial: '# hi' });
		const editor = await waitForEditor(host);

		expect(editor.getModel()?.getLanguageId()).toBe('markdown');

		const raw = editor.getRawOptions();
		expect(raw.lineNumbers).toBe('off');
		expect(raw.minimap?.enabled).toBe(false);
		expect(raw.wordWrap).toBe('on');
		expect(raw.folding).toBe(false);
	});

	it('lets options override the defaults', async () => {
		const { host } = await renderHost({ options: { lineNumbers: 'on' } });
		const editor = await waitForEditor(host);

		expect(editor.getRawOptions().lineNumbers).toBe('on');
	});

	it('toggles bold with the markdown-bold action', async () => {
		const { host } = await renderHost({ initial: 'hello' });
		const editor = await waitForEditor(host);

		editor.setSelection({
			startLineNumber: 1,
			startColumn: 1,
			endLineNumber: 1,
			endColumn: 6
		});
		await editor.getAction('markdown-bold')!.run();
		expect(editor.getValue()).toBe('**hello**');

		// the action leaves the inner text selected — running again unwraps
		await editor.getAction('markdown-bold')!.run();
		expect(editor.getValue()).toBe('hello');
	});

	it('toggles bold over a multi-line selection and keeps it selected', async () => {
		const { host } = await renderHost({ initial: 'one\ntwo' });
		const editor = await waitForEditor(host);

		editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 4 });
		await editor.getAction('markdown-bold')!.run();
		expect(editor.getValue()).toBe('**one\ntwo**');
		expect(editor.getModel()!.getValueInRange(editor.getSelection()!)).toBe('one\ntwo');

		await editor.getAction('markdown-bold')!.run();
		expect(editor.getValue()).toBe('one\ntwo');
		expect(editor.getModel()!.getValueInRange(editor.getSelection()!)).toBe('one\ntwo');
	});

	it('wraps the selection as a link with the url placeholder selected', async () => {
		const { host } = await renderHost({ initial: 'click' });
		const editor = await waitForEditor(host);

		editor.setSelection({
			startLineNumber: 1,
			startColumn: 1,
			endLineNumber: 1,
			endColumn: 6
		});
		await editor.getAction('markdown-link')!.run();

		expect(editor.getValue()).toBe('[click](url)');
		const selection = editor.getSelection()!;
		expect(editor.getModel()!.getValueInRange(selection)).toBe('url');
	});

	it('selects the url placeholder after linking a multi-line selection', async () => {
		const { host } = await renderHost({ initial: 'one\ntwo' });
		const editor = await waitForEditor(host);

		editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 4 });
		await editor.getAction('markdown-link')!.run();

		expect(editor.getValue()).toBe('[one\ntwo](url)');
		expect(editor.getModel()!.getValueInRange(editor.getSelection()!)).toBe('url');
	});

	it('adds and removes italic without touching bold markers', async () => {
		const { host } = await renderHost({ initial: '**bold**' });
		const editor = await waitForEditor(host);

		// just the word, with the bold markers around the selection
		editor.setSelection({ startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 7 });
		await editor.getAction('markdown-italic')!.run();
		expect(editor.getValue()).toBe('***bold***');
		await editor.getAction('markdown-italic')!.run();
		expect(editor.getValue()).toBe('**bold**');

		// the whole text, with the bold markers inside the selection
		editor.setSelection({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 9 });
		await editor.getAction('markdown-italic')!.run();
		expect(editor.getValue()).toBe('***bold***');
	});

	it('wraps a selected marker character instead of deleting it', async () => {
		const { host } = await renderHost({ initial: 'a * b' });
		const editor = await waitForEditor(host);

		editor.setSelection({ startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 4 });
		await editor.getAction('markdown-italic')!.run();

		expect(editor.getValue()).toBe('a *** b');
	});

	it('continues lists on Enter', async () => {
		const { host } = await renderHost({ initial: '- item' });
		const editor = await waitForEditor(host);

		editor.setPosition({ lineNumber: 1, column: 7 });
		editor.focus();
		await userEvent.keyboard('{Enter}');

		await vi.waitFor(() => {
			expect(editor.getValue()).toBe('- item\n- ');
		});
		expect(editor.getPosition()).toMatchObject({ lineNumber: 2, column: 3 });
	});

	it('leaves Enter with a modifier to monaco', async () => {
		const { host } = await renderHost({ initial: '- item' });
		const editor = await waitForEditor(host);

		editor.setPosition({ lineNumber: 1, column: 7 });
		editor.focus();
		await userEvent.keyboard('{Shift>}{Enter}{/Shift}');

		await vi.waitFor(() => expect(editor.getValue()).toBe('- item\n'));
	});

	it('replaces a selection that ends a list item on Enter', async () => {
		const { host } = await renderHost({ initial: '- item' });
		const editor = await waitForEditor(host);

		editor.setSelection({ startLineNumber: 1, startColumn: 3, endLineNumber: 1, endColumn: 7 });
		editor.focus();
		await userEvent.keyboard('{Enter}');

		await vi.waitFor(() => expect(editor.getValue()).toBe('- \n'));
	});

	it('removes empty list items on Enter', async () => {
		const { host } = await renderHost({ initial: '- item\n- ' });
		const editor = await waitForEditor(host);

		editor.setPosition({ lineNumber: 2, column: 3 });
		editor.focus();
		await userEvent.keyboard('{Enter}');

		await vi.waitFor(() => {
			expect(editor.getValue()).toBe('- item\n');
		});
	});

	it('applies inline bold/italic decorations', async () => {
		const { host } = await renderHost({ initial: '**bold** and *em*' });
		await waitForEditor(host);

		await vi.waitFor(() => {
			expect(document.querySelector('.markdown-strong')).not.toBeNull();
			expect(document.querySelector('.markdown-emphasis')).not.toBeNull();
		});
	});

	it('decorates a workspace file as soon as it opens', async () => {
		const workspace = new Workspace({
			name: `test-markdown-${crypto.randomUUID()}`,
			initialFiles: { 'a.md': '**bold**' },
			entryFile: 'a.md'
		});
		const { host } = await renderHost({ workspace });
		const editor = await waitForEditor(host);
		await vi.waitFor(() => expect(editor.getValue()).toBe('**bold**'));

		await vi.waitFor(() => expect(document.querySelector('.markdown-strong')).not.toBeNull());
	});

	it('skips decorations when inlineDecorations is false', async () => {
		const { host } = await renderHost({ initial: '**bold**', inlineDecorations: false });
		const editor = await waitForEditor(host);

		// give the renderer time to paint the line before asserting absence
		await vi.waitFor(() => {
			expect(document.querySelector('.view-line')).not.toBeNull();
		});
		await new Promise((resolve) => setTimeout(resolve, 300));

		expect(editor.getValue()).toBe('**bold**');
		expect(document.querySelector('.markdown-strong')).toBeNull();
	});
});
