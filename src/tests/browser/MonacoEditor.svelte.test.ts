import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import MonacoEditor from '../../lib/MonacoEditor.svelte';
import { preloadMonaco } from '../../lib/monaco.js';
import type { MonacoCodeEditor } from '../../lib/types.js';
import MonacoHost from './fixtures/MonacoHost.svelte';

// preloaded so theme switches in these tests don't wait on a fetch
await preloadMonaco({ themes: ['vitesse-dark', 'vitesse-light'] });

interface MonacoHostApi {
	getValue(): string;
	setValue(next: string): void;
	getEditor(): MonacoCodeEditor | undefined;
	setTheme(next: string): void;
	setLanguage(next: string): void;
	setReadOnly(next: boolean): void;
}

/** Renders the host fixture; `component` is cast to its exported functions. */
async function renderHost(props: Record<string, unknown> = {}) {
	const screen = await render(MonacoHost, props);
	return { screen, host: screen.component as unknown as MonacoHostApi };
}

async function waitForEditor(host: MonacoHostApi): Promise<MonacoCodeEditor> {
	return await vi.waitFor(
		() => {
			const editor = host.getEditor();
			if (!editor) throw new Error('editor not ready yet');
			return editor;
		},
		{ timeout: 25_000, interval: 100 }
	);
}

describe('MonacoEditor', () => {
	it('creates an editor with the initial value', async () => {
		const { host } = await renderHost({ initial: 'hello world' });
		const editor = await waitForEditor(host);

		expect(editor.getValue()).toBe('hello world');
		expect(document.querySelector('.monaco-editor')).not.toBeNull();
	});

	it('propagates editor edits to the bound value', async () => {
		const { host } = await renderHost({ initial: 'world' });
		const editor = await waitForEditor(host);

		editor.trigger('test', 'type', { text: 'hello ' });

		await vi.waitFor(() => {
			expect(host.getValue()).toBe('hello world');
		});
		expect(host.getValue()).toBe(editor.getValue());
	});

	it('applies external value changes to the editor', async () => {
		const { host } = await renderHost({ initial: 'before' });
		const editor = await waitForEditor(host);

		host.setValue('after');

		await vi.waitFor(() => {
			expect(editor.getValue()).toBe('after');
		});
	});

	it('preserves the undo stack and cursor across external value changes', async () => {
		const { host } = await renderHost({ initial: 'start' });
		const editor = await waitForEditor(host);

		// a user edit at the end, then a cursor placed mid-document
		editor.setPosition({ lineNumber: 1, column: 6 });
		editor.trigger('test', 'type', { text: '!' });
		await vi.waitFor(() => expect(host.getValue()).toBe('start!'));
		editor.setPosition({ lineNumber: 1, column: 3 });

		// an external push (e.g. a query refresh) replaces the value
		host.setValue('external value');
		await vi.waitFor(() => expect(editor.getValue()).toBe('external value'));

		// cursor survives the external push (setValue would snap it to 1:1)
		expect(editor.getPosition()).toMatchObject({ lineNumber: 1, column: 3 });

		// undo still walks back through history rather than being reset
		editor.trigger('test', 'undo', null);
		await vi.waitFor(() => expect(editor.getValue()).toBe('start!'));
		editor.trigger('test', 'undo', null);
		await vi.waitFor(() => expect(editor.getValue()).toBe('start'));
	});

	it('calls onready with the editor and monaco namespace', async () => {
		const onready = vi.fn();
		const { host } = await renderHost({ initial: '', onready });
		const editor = await waitForEditor(host);

		expect(onready).toHaveBeenCalledTimes(1);
		expect(onready.mock.calls[0][0]).toBe(editor);
		expect(onready.mock.calls[0][1]).toHaveProperty('editor');
		expect(onready.mock.calls[0][1]).toHaveProperty('Range');
	});

	it('switches to a theme that was never listed', async () => {
		const { host } = await renderHost({ initial: 'late theme', theme: 'vitesse-dark' });
		await waitForEditor(host);

		const background = () =>
			getComputedStyle(document.querySelector('.monaco-editor') as HTMLElement).backgroundColor;
		const before = background();

		host.setTheme('andromeeda');

		await vi.waitFor(() => expect(background()).not.toBe(before), { timeout: 20_000 });
	});

	it('keeps the current theme when a new one cannot be loaded', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		await preloadMonaco().then((monaco) => monaco.editor.setTheme('vitesse-dark'));
		const { host } = await renderHost({ initial: 'late theme', theme: 'no-such-theme' });
		await waitForEditor(host);

		expect(error).toHaveBeenCalled();
		expect(
			getComputedStyle(document.querySelector('.monaco-editor') as HTMLElement).backgroundColor
		).toBe('rgb(18, 18, 18)');
		error.mockRestore();
	});

	it('switches themes reactively', async () => {
		const { host } = await renderHost({
			initial: 'theme test',
			theme: 'vitesse-dark',
			themes: ['vitesse-light']
		});
		await waitForEditor(host);

		const editorEl = () => document.querySelector('.monaco-editor') as HTMLElement;
		const before = getComputedStyle(editorEl()).backgroundColor;

		host.setTheme('vitesse-light');

		await vi.waitFor(() => {
			expect(getComputedStyle(editorEl()).backgroundColor).not.toBe(before);
		});
	});

	it('switches the model language reactively', async () => {
		const { host } = await renderHost({ initial: '# hi', language: 'plaintext' });
		const editor = await waitForEditor(host);
		expect(editor.getModel()?.getLanguageId()).toBe('plaintext');

		host.setLanguage('markdown');

		await vi.waitFor(() => {
			expect(editor.getModel()?.getLanguageId()).toBe('markdown');
		});
	});

	it('applies reactive options (readOnly) live', async () => {
		const { host } = await renderHost({ initial: 'locked', readOnly: true });
		const editor = await waitForEditor(host);

		// read-only: typing is rejected
		editor.trigger('test', 'type', { text: 'x' });
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(editor.getValue()).toBe('locked');

		// unlock via the reactive options prop — typing now lands
		host.setReadOnly(false);
		await vi.waitFor(() => {
			editor.trigger('test', 'type', { text: '!' });
			expect(editor.getValue()).not.toBe('locked');
		});
	});

	it('applies external value changes while read-only', async () => {
		const { host } = await renderHost({ initial: 'before', readOnly: true });
		const editor = await waitForEditor(host);

		host.setValue('after');

		await vi.waitFor(() => expect(editor.getValue()).toBe('after'));
		expect(host.getValue()).toBe('after');
	});

	it('renders a hidden form input kept in sync with the value', async () => {
		const direct = await render(MonacoEditor, { name: 'content', value: 'form text' });

		const input = document.querySelector<HTMLInputElement>('input[name="content"]');
		expect(input).not.toBeNull();
		expect(input!.value).toBe('form text');
		await direct.unmount();
	});

	it('cleans up the editor on unmount', async () => {
		const { screen, host } = await renderHost({ initial: 'bye' });
		await waitForEditor(host);

		await screen.unmount();

		expect(document.querySelector('.monaco-editor')).toBeNull();
	});
});
