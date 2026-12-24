import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InitOptions } from '../../lib/types.js';

const { initMock, lazyMock, loadThemeMock, coreLoadThemeMock } = vi.hoisted(() => ({
	initMock: vi.fn(async (options: unknown) => ({ __monaco: true, options })),
	lazyMock: vi.fn(),
	loadThemeMock: vi.fn(async (theme: unknown) => void theme),
	coreLoadThemeMock: vi.fn(async (theme: unknown) => void theme)
}));

vi.mock('modern-monaco', () => ({ init: initMock, lazy: lazyMock, loadTheme: loadThemeMock }));
// modern-monaco/core resolves to the same engine as modern-monaco at runtime
// (see monaco.ts) — reuse the same mocks to exercise that in tests.
vi.mock('modern-monaco/core', () => ({
	init: initMock,
	lazy: lazyMock,
	loadTheme: coreLoadThemeMock
}));

/** The part of a workspace the wrapper touches while attaching it. */
function fakeWorkspace() {
	return { setupMonaco: vi.fn(), fs: { watch: vi.fn() } };
}

/** Fresh copy of the module so singleton state resets between tests. */
async function loadModule() {
	vi.resetModules();
	return await import('../../lib/monaco.js');
}

describe('preloadMonaco', () => {
	beforeEach(() => {
		initMock.mockClear();
		loadThemeMock.mockClear();
		// monaco.ts only checks `typeof window`, so a stub is enough in node
		vi.stubGlobal('window', {});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('throws outside the browser', async () => {
		const { preloadMonaco } = await loadModule();
		vi.unstubAllGlobals();
		expect(() => preloadMonaco()).toThrow(/browser-only/);
	});

	it('initializes once and returns the same promise', async () => {
		const { preloadMonaco } = await loadModule();
		const first = preloadMonaco();
		const second = preloadMonaco();
		expect(second).toBe(first);
		await first;
		expect(initMock).toHaveBeenCalledTimes(1);
	});

	it('merges options from callers that register before init resolves', async () => {
		const { preloadMonaco } = await loadModule();
		preloadMonaco({ themes: ['rose-pine-dawn'] });
		preloadMonaco({ themes: ['rose-pine-moon', 'rose-pine-dawn'], defaultTheme: 'rose-pine-dawn' });
		await preloadMonaco();

		expect(initMock).toHaveBeenCalledTimes(1);
		expect(initMock).toHaveBeenCalledWith({
			// caller themes first, then the always-registered default pair
			themes: ['rose-pine-dawn', 'rose-pine-moon', 'vitesse-dark', 'vitesse-light'],
			defaultTheme: 'rose-pine-dawn'
		});
	});

	it('loads late themes without a warning, but warns on late langs', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { preloadMonaco } = await loadModule();
		const first = preloadMonaco({ themes: ['rose-pine-dawn'] });
		await first;

		await preloadMonaco({ themes: ['late'], defaultTheme: 'late-default' });

		expect(loadThemeMock.mock.calls).toEqual([['late'], ['late-default']]);
		expect(warn).not.toHaveBeenCalled();
		// loaded themes are no longer new
		expect(preloadMonaco({ themes: ['late'] })).toBe(first);

		await preloadMonaco({ langs: ['too-late'] });

		expect(warn).toHaveBeenCalledWith(expect.stringContaining('already initialized'));
		expect(initMock).toHaveBeenCalledTimes(1);
	});

	it('resolves and logs when a late theme fails, and retries it later', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { preloadMonaco } = await loadModule();
		const monaco = await preloadMonaco();
		loadThemeMock.mockRejectedValueOnce(new Error('offline'));

		await expect(preloadMonaco({ themes: ['flaky'] })).resolves.toBe(monaco);
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining('[modern-monaco-svelte]'),
			'flaky',
			expect.any(Error)
		);

		await preloadMonaco({ themes: ['flaky'] });
		expect(loadThemeMock).toHaveBeenCalledTimes(2);
	});

	it('registers the default light/dark pair even without options', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { preloadMonaco } = await loadModule();
		await preloadMonaco();

		expect(initMock).toHaveBeenCalledWith({ themes: ['vitesse-dark', 'vitesse-light'] });

		// an editor following prefers-color-scheme can mount late without noise
		await preloadMonaco({ themes: ['vitesse-light', 'vitesse-dark'] });
		expect(warn).not.toHaveBeenCalled();
	});

	it('retries on the next call after init fails', async () => {
		const { preloadMonaco } = await loadModule();
		initMock.mockRejectedValueOnce(new Error('theme fetch failed'));

		await expect(preloadMonaco()).rejects.toThrow('theme fetch failed');
		await expect(preloadMonaco({ themes: ['rose-pine-dawn'] })).resolves.toBeDefined();

		expect(initMock).toHaveBeenCalledTimes(2);
	});

	it('stays silent when late options are already covered by init', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { preloadMonaco } = await loadModule();
		await preloadMonaco({ themes: ['rose-pine-dawn'], langs: ['markdown'] });

		await preloadMonaco({ themes: ['rose-pine-dawn'] });
		await preloadMonaco({ langs: ['markdown'] });

		expect(warn).not.toHaveBeenCalled();
	});

	it('treats the bundled default theme as registered', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { preloadMonaco } = await loadModule();
		await preloadMonaco();

		await preloadMonaco({ themes: ['vitesse-dark'] });

		expect(warn).not.toHaveBeenCalled();
	});

	it('does not warn when a workspace arrives after init (handled via attachWorkspace)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { preloadMonaco } = await loadModule();
		await preloadMonaco();

		const workspace = fakeWorkspace();
		await preloadMonaco({ workspace } as never);

		expect(warn).not.toHaveBeenCalled();
	});
});

describe('late init options', () => {
	beforeEach(() => vi.stubGlobal('window', {}));

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('stays silent when the same custom theme and grammar objects are passed again', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { preloadMonaco } = await loadModule();
		const options = {
			themes: [{ name: 'custom', colors: {} }],
			langs: [{ name: 'custom', scopeName: 'source.custom', patterns: [], repository: {} }]
		};
		await preloadMonaco(options);
		await preloadMonaco(options);

		expect(warn).not.toHaveBeenCalled();
	});

	it('warns about a late highlighter', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { preloadMonaco } = await loadModule();
		await preloadMonaco();
		await preloadMonaco({ highlighter: {} } as never);

		expect(warn).toHaveBeenCalledWith(expect.stringContaining('already initialized'));
	});
});

describe('attachWorkspace', () => {
	beforeEach(() => {
		initMock.mockClear();
		vi.stubGlobal('window', {});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('wires a late workspace exactly once', async () => {
		const { attachWorkspace, preloadMonaco } = await loadModule();
		const monaco = await preloadMonaco();
		const workspace = fakeWorkspace();

		attachWorkspace(workspace as never, monaco);
		attachWorkspace(workspace as never, monaco);

		expect(workspace.setupMonaco).toHaveBeenCalledTimes(1);
		expect(workspace.setupMonaco).toHaveBeenCalledWith(monaco);
	});

	it('does not re-attach a workspace that went through init', async () => {
		const { attachWorkspace, preloadMonaco } = await loadModule();
		const workspace = fakeWorkspace();
		const monaco = await preloadMonaco({ workspace } as never);

		attachWorkspace(workspace as never, monaco);

		expect(workspace.setupMonaco).not.toHaveBeenCalled();
	});

	it('attaches a workspace whose init failed', async () => {
		const { attachWorkspace, preloadMonaco } = await loadModule();
		const workspace = fakeWorkspace();
		initMock.mockRejectedValueOnce(new Error('offline'));
		await expect(preloadMonaco({ workspace } as never)).rejects.toThrow('offline');

		const monaco = await preloadMonaco();
		attachWorkspace(workspace as never, monaco);

		expect(workspace.setupMonaco).toHaveBeenCalledTimes(1);
	});

	it('reports when the upstream attachment hook is missing', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { attachWorkspace, preloadMonaco } = await loadModule();
		const monaco = await preloadMonaco();

		attachWorkspace({} as never, monaco);

		expect(error).toHaveBeenCalledWith(expect.stringContaining('setupMonaco'));
	});
});

describe('ensureLazyEditor', () => {
	beforeEach(() => {
		lazyMock.mockClear();
		vi.stubGlobal('window', {});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('calls lazy() once with merged options', async () => {
		const { ensureLazyEditor } = await loadModule();
		ensureLazyEditor({ themes: ['vitesse-dark'] });
		ensureLazyEditor({ themes: ['vitesse-light'] });
		await ensureLazyEditor();

		expect(lazyMock).toHaveBeenCalledTimes(1);
		expect(lazyMock).toHaveBeenCalledWith({ themes: ['vitesse-dark', 'vitesse-light'] });
	});

	it('is independent from the preloadMonaco singleton', async () => {
		const { ensureLazyEditor, preloadMonaco } = await loadModule();
		await preloadMonaco({ themes: ['a'] });
		await ensureLazyEditor({ themes: ['b'] });

		expect(initMock).toHaveBeenCalledWith({ themes: ['a', 'vitesse-dark', 'vitesse-light'] });
		// lazy mode loads themes per element — no base pair injected
		expect(lazyMock).toHaveBeenCalledWith({ themes: ['b'] });
	});

	it('warns on late options that ask for anything new', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { ensureLazyEditor } = await loadModule();
		await ensureLazyEditor({ themes: ['vitesse-dark'] });

		await ensureLazyEditor({ themes: ['vitesse-dark'] });
		expect(warn).not.toHaveBeenCalled();

		await ensureLazyEditor({ themes: ['too-late'] });
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('already initialized'));
		expect(lazyMock).toHaveBeenCalledTimes(1);
	});

	it('still warns on a late workspace (lazy mode cannot attach late)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { ensureLazyEditor } = await loadModule();
		await ensureLazyEditor();

		await ensureLazyEditor({ workspace: fakeWorkspace() } as never);

		expect(warn).toHaveBeenCalledWith(expect.stringContaining('already initialized'));
	});
});

describe('preloadMonacoCore', () => {
	beforeEach(() => {
		initMock.mockClear();
		vi.stubGlobal('window', {});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('does not inject the default light/dark pair (core has no bundled themes)', async () => {
		const { preloadMonacoCore } = await loadModule();
		await preloadMonacoCore({ themes: ['core-demo-ink'] });

		expect(initMock).toHaveBeenCalledWith({ themes: ['core-demo-ink'] });
	});

	it('loads late themes through modern-monaco/core', async () => {
		loadThemeMock.mockClear();
		const { preloadMonacoCore } = await loadModule();
		await preloadMonacoCore();

		await preloadMonacoCore({ themes: ['core-demo-ink'] });

		expect(coreLoadThemeMock).toHaveBeenCalledWith('core-demo-ink');
		expect(loadThemeMock).not.toHaveBeenCalled();
	});

	it('shares its init singleton with preloadMonaco: only the first call actually loads', async () => {
		const { preloadMonaco, preloadMonacoCore } = await loadModule();

		await preloadMonaco({ themes: ['a'] });
		expect(() => preloadMonacoCore({ themes: ['core-demo-ink'] })).toThrow(
			/already initialized via 'modern-monaco'/
		);

		// modern-monaco/core is never actually loaded once modern-monaco already won
		expect(initMock).toHaveBeenCalledTimes(1);
		expect(initMock).toHaveBeenCalledWith({ themes: ['a', 'vitesse-dark', 'vitesse-light'] });
	});

	it('throws the same way in reverse order (core wins, default is rejected)', async () => {
		const { preloadMonaco, preloadMonacoCore } = await loadModule();

		await preloadMonacoCore({ themes: ['core-demo-ink'] });
		expect(() => preloadMonaco({ themes: ['a'] })).toThrow(
			/already initialized via 'modern-monaco\/core'/
		);

		expect(initMock).toHaveBeenCalledTimes(1);
		expect(initMock).toHaveBeenCalledWith({ themes: ['core-demo-ink'] });
	});
});

describe('mergeInitOptions', () => {
	it('returns empty options for an empty list', async () => {
		const { mergeInitOptions } = await loadModule();
		expect(mergeInitOptions([])).toEqual({});
	});

	it('concatenates and deduplicates string themes and langs, preserving order', async () => {
		const { mergeInitOptions } = await loadModule();
		expect(
			mergeInitOptions([
				{ themes: ['a', 'b'], langs: ['markdown'] },
				{ themes: ['b', 'c'], langs: ['markdown', 'yaml'] }
			])
		).toEqual({ themes: ['a', 'b', 'c'], langs: ['markdown', 'yaml'] });
	});

	it('deduplicates URL entries by href', async () => {
		const { mergeInitOptions } = await loadModule();
		const url = 'https://example.com/theme.json';
		const merged = mergeInitOptions([
			{ themes: [new URL(url)] },
			{ themes: [new URL(url), 'extra'] }
		]);
		expect(merged.themes).toHaveLength(2);
		expect(merged.themes?.[1]).toBe('extra');
	});

	it('keeps non-string theme inputs even when repeated', async () => {
		const { mergeInitOptions } = await loadModule();
		const custom = { name: 'custom', colors: {} };
		const merged = mergeInitOptions([{ themes: [custom] }, { themes: [custom] }]);
		expect(merged.themes).toHaveLength(2);
	});

	it('passes through every other modern-monaco option', async () => {
		const { mergeInitOptions } = await loadModule();
		const highlighter = {};
		expect(
			mergeInitOptions([{ highlighter, engine: 'oniguruma' }, { cdn: undefined }] as never)
		).toEqual({ highlighter, engine: 'oniguruma' });
	});

	it('uses the last defined value for scalar options', async () => {
		const { mergeInitOptions } = await loadModule();
		const lsp: InitOptions['lsp'] = { formatting: { tabSize: 2, insertSpaces: true } };
		expect(
			mergeInitOptions([
				{ defaultTheme: 'one', cdn: 'https://a.example' },
				{ defaultTheme: 'two', lsp },
				{ cdn: 'https://b.example' }
			])
		).toEqual({ defaultTheme: 'two', cdn: 'https://b.example', lsp });
	});
});
