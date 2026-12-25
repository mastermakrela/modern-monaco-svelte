<script lang="ts">
	import { onMount } from 'svelte';
	import type { Workspace } from 'modern-monaco';
	import { lazyOptionsScript, serializeLazyOptions } from './lazy-options.js';
	import { ensureLazyEditor } from './monaco.js';
	import { DEFAULT_DARK_THEME, DEFAULT_LIGHT_THEME, resolveTheme } from './theme.svelte.js';
	import type { EditorOptions, InitOptions } from './types.js';

	interface Props {
		/**
		 * Server-rendered editor HTML from `modern-monaco-svelte/ssr`
		 * (`renderEditor` / `renderMarkdownEditor`). Takes precedence over the
		 * other content props and gives a zero-flash pre-highlighted editor.
		 */
		html?: string;
		/**
		 * Initial code (one-way: lazy mode exposes no editor instance, so
		 * there is no value binding — use `MonacoEditor` for that).
		 */
		value?: string;
		/**
		 * File to open. With `workspace` the file is opened from (or created
		 * in) the workspace; without it the name just determines the language.
		 */
		filename?: string;
		/** Language id (defaults to what `filename` implies, else plain text). */
		language?: string;
		/**
		 * Theme for this editor. When omitted, the system's
		 * `prefers-color-scheme` picks between `themeLight`/`themeDark` at
		 * mount — lazy mode cannot switch themes later (no editor handle).
		 */
		theme?: string;
		/** Theme used when the system prefers light (no explicit `theme`). */
		themeLight?: string;
		/** Theme used when the system prefers dark (no explicit `theme`). */
		themeDark?: string;
		/** Monaco editor options applied by the `<monaco-editor>` element. */
		options?: EditorOptions;
		/**
		 * Extra modern-monaco init options. `lazy()` is page-global and
		 * captures its options once — the first mounting editor (or an early
		 * `ensureLazyEditor()` call) must carry them all.
		 */
		init?: InitOptions;
		/**
		 * Workspace backing the editor. Edits are persisted to the workspace
		 * filesystem (IndexedDB by default).
		 */
		workspace?: Workspace;
		/**
		 * Called with the file's new content when it changes. Only available
		 * with `workspace` (observed via `workspace.fs.watch`).
		 */
		onchange?: (value: string) => void;
		/** Class for the outer container (size the editor through it). */
		class?: string;
	}

	let {
		html,
		value = '',
		filename,
		language,
		theme,
		themeLight = DEFAULT_LIGHT_THEME,
		themeDark = DEFAULT_DARK_THEME,
		options = {},
		init,
		workspace,
		onchange,
		class: className = ''
	}: Props = $props();

	const resolvedTheme = $derived(resolveTheme(theme, themeLight, themeDark));

	// the element leaves the editor empty when nothing names a language
	const resolvedLanguage = $derived(language ?? (filename || workspace ? undefined : 'plaintext'));
	const lazyInput = $derived(filename ? { filename, code: value } : value);
	const lazyOptions = $derived({
		...(resolvedLanguage ? { language: resolvedLanguage } : {}),
		theme: resolvedTheme,
		...options
	});

	let container: HTMLDivElement;

	onMount(() => {
		// hydration keeps the server's script, which had to guess the color scheme
		const script = html ? null : container.querySelector('script.monaco-editor-options');
		if (script) script.textContent = serializeLazyOptions(lazyInput, lazyOptions);

		void ensureLazyEditor({
			...(workspace ? { workspace } : {}),
			...init,
			// the element only registers the first editor's theme with monaco
			themes: [...(html ? [] : [resolvedTheme]), ...(init?.themes ?? [])]
		});

		if (workspace && onchange) {
			const target = filename ?? workspace.entryFile;
			if (target) {
				return workspace.fs.watch(target, (kind: 'create' | 'modify' | 'remove') => {
					if (kind === 'modify') {
						void workspace.fs.readTextFile(target).then(onchange);
					}
				});
			}
		}
	});
</script>

<div class={`mms-lazy ${className}`.trim()} bind:this={container}>
	{#if html}
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- trusted server-rendered editor markup -->
		{@html html}
	{:else}
		<monaco-editor>
			<!-- svelte-ignore hydration_html_changed (onMount puts in the client's theme) -->
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- JSON is escaped by lazyOptionsScript -->
			{@html lazyOptionsScript(lazyInput, lazyOptions)}
		</monaco-editor>
	{/if}
</div>

<style>
	.mms-lazy {
		display: block;
		position: relative;
		overflow: hidden;
	}
</style>
