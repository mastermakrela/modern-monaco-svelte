import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LazyMonacoEditor from '../../lib/LazyMonacoEditor.svelte';

it('registers the theme of every lazy editor on the page', async () => {
	await render(LazyMonacoEditor, { value: 'one', theme: 'vitesse-dark' });
	await render(LazyMonacoEditor, { value: 'two', theme: 'min-light' });

	// monaco has one active theme per page: the last editor's, or its own
	// built-in one (black text) when that theme was never registered
	await vi.waitFor(
		() => {
			expect(document.querySelectorAll('.monaco-editor .view-lines')).toHaveLength(2);
			const editor = document.querySelector('.monaco-editor')!;
			expect(getComputedStyle(editor).getPropertyValue('--vscode-editor-foreground')).toBe(
				'#212121'
			);
		},
		{ timeout: 25_000, interval: 100 }
	);
});
