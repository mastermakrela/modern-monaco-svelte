import { Workspace } from 'modern-monaco';
import { describe, expect, it, vi } from 'vitest';
import { preloadMonaco } from '../../lib/monaco.js';
import type { MonacoCodeEditor, MonacoDiffEditorInstance } from '../../lib/types.js';
import DiffHost from './fixtures/DiffHost.svelte';
import WorkspaceHost from './fixtures/WorkspaceHost.svelte';
import { render } from 'vitest-browser-svelte';

// preloaded so mounting in these tests doesn't wait on a fetch
await preloadMonaco({ themes: ['vitesse-dark', 'vitesse-light'] });

interface DiffHostApi {
	getModified(): string;
	setModified(next: string): void;
	setOriginal(next: string): void;
	getEditor(): MonacoDiffEditorInstance | undefined;
	setLanguage(next: string): void;
	setReadOnly(next: boolean): void;
	setTheme(next: string): void;
}

async function renderHost(props: Record<string, unknown> = {}) {
	const screen = await render(DiffHost, props);
	return { screen, host: screen.component as unknown as DiffHostApi };
}

async function waitForEditor(host: DiffHostApi): Promise<MonacoDiffEditorInstance> {
	return await vi.waitFor(
		() => {
			const editor = host.getEditor();
			if (!editor?.getModel()) throw new Error('diff editor not ready yet');
			return editor;
		},
		{ timeout: 25_000, interval: 100 }
	);
}

describe('MonacoDiffEditor', () => {
	it('creates a diff editor with both sides populated', async () => {
		const { host } = await renderHost({ original: 'line one', modified: 'line two' });
		const editor = await waitForEditor(host);

		expect(editor.getModel()?.original.getValue()).toBe('line one');
		expect(editor.getModel()?.modified.getValue()).toBe('line two');
		expect(document.querySelector('.monaco-diff-editor')).not.toBeNull();
	});

	it('applies external changes to each side', async () => {
		const { host } = await renderHost({ original: 'a', modified: 'b' });
		const editor = await waitForEditor(host);

		host.setOriginal('a2');
		host.setModified('b2');

		await vi.waitFor(() => {
			expect(editor.getModel()?.original.getValue()).toBe('a2');
			expect(editor.getModel()?.modified.getValue()).toBe('b2');
		});
	});

	it('switches to a theme that was never listed', async () => {
		const { host } = await renderHost({ original: 'a', modified: 'b', theme: 'vitesse-dark' });
		await waitForEditor(host);

		const background = () =>
			getComputedStyle(document.querySelector('.monaco-editor') as HTMLElement).backgroundColor;
		const before = background();

		host.setTheme('dracula');

		await vi.waitFor(() => expect(background()).not.toBe(before), { timeout: 20_000 });
	});

	it('keeps the modified side read-only by default', async () => {
		const { host } = await renderHost({ original: 'x', modified: 'y' });
		const editor = await waitForEditor(host);

		// typing is rejected while read-only (the default)
		editor.getModifiedEditor().trigger('test', 'type', { text: 'z' });
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(host.getModified()).toBe('y');
	});

	it('propagates edits to the bound modified value when editable', async () => {
		const { host } = await renderHost({ original: 'orig', modified: 'world', readOnly: false });
		const editor = await waitForEditor(host);

		const modifiedEditor = editor.getModifiedEditor();
		modifiedEditor.setPosition({ lineNumber: 1, column: 1 });
		modifiedEditor.trigger('test', 'type', { text: 'hello ' });

		await vi.waitFor(() => {
			expect(host.getModified()).toBe('hello world');
		});
		expect(host.getModified()).toBe(modifiedEditor.getValue());
	});

	it('calls onready with the diff editor and monaco namespace', async () => {
		const onready = vi.fn();
		const { host } = await renderHost({ original: '', modified: '', onready });
		const editor = await waitForEditor(host);

		expect(onready).toHaveBeenCalledTimes(1);
		expect(onready.mock.calls[0][0]).toBe(editor);
		expect(onready.mock.calls[0][1]).toHaveProperty('editor');
	});

	it('supports multiple diff editors on one page (unique model URIs)', async () => {
		const a = await renderHost({ original: 'a-orig', modified: 'a-mod' });
		const b = await renderHost({ original: 'b-orig', modified: 'b-mod' });
		const editorA = await waitForEditor(a.host);
		const editorB = await waitForEditor(b.host);

		expect(editorA.getModel()?.original.getValue()).toBe('a-orig');
		expect(editorA.getModel()?.modified.getValue()).toBe('a-mod');
		expect(editorB.getModel()?.original.getValue()).toBe('b-orig');
		expect(editorB.getModel()?.modified.getValue()).toBe('b-mod');
	});

	it('swaps the language without disposing models still in use', async () => {
		const { host } = await renderHost({ original: 'a', modified: 'b' });
		const editor = await waitForEditor(host);
		// monaco reports a model disposed under a live diff editor as an uncaught error
		const errors: string[] = [];
		const onError = (event: ErrorEvent) => errors.push(event.message);
		window.addEventListener('error', onError);

		host.setLanguage('python');
		await vi.waitFor(() => expect(editor.getModel()?.modified.getLanguageId()).toBe('python'));
		await new Promise((resolve) => setTimeout(resolve, 100));
		window.removeEventListener('error', onError);

		expect(errors).toEqual([]);
		expect(editor.getModel()?.original.getValue()).toBe('a');
	});

	it('diffs workspace files without touching other editors on the page', async () => {
		const workspace = new Workspace({
			name: `test-diff-${crypto.randomUUID()}`,
			initialFiles: { 'open.md': 'open', 'before.md': 'before', 'after.md': 'after' },
			entryFile: 'open.md'
		});
		const other = await render(WorkspaceHost, { workspace, options: { readOnly: true } });
		const otherHost = other.component as unknown as { getEditor(): MonacoCodeEditor | undefined };
		await vi.waitFor(() => expect(otherHost.getEditor()?.getValue()).toBe('open'), {
			timeout: 25_000
		});

		const { host } = await renderHost({
			workspace,
			originalFile: 'before.md',
			modifiedFile: 'after.md'
		});
		const editor = await waitForEditor(host);

		expect(editor.getModel()?.original.getValue()).toBe('before');
		expect(editor.getModel()?.modified.getValue()).toBe('after');
		expect(host.getModified()).toBe('after');
		expect(otherHost.getEditor()?.getValue()).toBe('open');
		expect(otherHost.getEditor()?.getRawOptions().readOnly).toBe(true);
	});

	it('opens workspace files when it is the only editor on the page', async () => {
		const workspace = new Workspace({
			name: `test-diff-${crypto.randomUUID()}`,
			initialFiles: { 'before.md': 'before', 'after.md': 'after' }
		});
		const { host } = await renderHost({
			workspace,
			originalFile: 'before.md',
			modifiedFile: 'after.md'
		});
		const editor = await waitForEditor(host);

		expect(editor.getModel()?.original.getValue()).toBe('before');
		editor.getModifiedEditor().trigger('test', 'type', { text: 'x' });
		expect(host.getModified()).toBe('after');
	});

	it('cleans up the editor on unmount', async () => {
		const { screen, host } = await renderHost({ original: 'bye', modified: 'bye' });
		await waitForEditor(host);

		await screen.unmount();

		expect(document.querySelector('.monaco-diff-editor')).toBeNull();
	});
});
