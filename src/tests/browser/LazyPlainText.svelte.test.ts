import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LazyMonacoEditor from '../../lib/LazyMonacoEditor.svelte';

it('shows the value without a language or filename', async () => {
	await render(LazyMonacoEditor, { value: 'plain-content' });

	await vi.waitFor(
		() => {
			expect(document.querySelector('.monaco-editor .view-lines')?.textContent).toContain(
				'plain-content'
			);
		},
		{ timeout: 25_000, interval: 100 }
	);
});
