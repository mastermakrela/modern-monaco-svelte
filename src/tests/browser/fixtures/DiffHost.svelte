<script lang="ts">
	import type { Workspace } from 'modern-monaco';
	import MonacoDiffEditor from '../../../lib/MonacoDiffEditor.svelte';
	import type { Monaco, MonacoDiffEditorInstance } from '../../../lib/types.js';

	let {
		original: initialOriginal = '',
		modified: initialModified = '',
		language: initialLanguage = 'plaintext',
		readOnly: initialReadOnly = true,
		theme: initialTheme = undefined,
		workspace = undefined,
		originalFile = undefined,
		modifiedFile = undefined,
		onready = undefined
	}: {
		original?: string;
		modified?: string;
		language?: string;
		readOnly?: boolean;
		theme?: string;
		workspace?: Workspace;
		originalFile?: string;
		modifiedFile?: string;
		onready?: (editor: MonacoDiffEditorInstance, monaco: Monaco) => void;
	} = $props();

	// intentional one-time snapshots of the initial props
	// svelte-ignore state_referenced_locally
	let original = $state(initialOriginal);
	// svelte-ignore state_referenced_locally
	let modified = $state(initialModified);
	let editor = $state<MonacoDiffEditorInstance>();
	// svelte-ignore state_referenced_locally
	let readOnly = $state(initialReadOnly);
	// svelte-ignore state_referenced_locally
	let language = $state(initialLanguage);
	// svelte-ignore state_referenced_locally
	let theme = $state(initialTheme);

	export function getModified(): string {
		return modified;
	}
	export function setModified(next: string) {
		modified = next;
	}
	export function setOriginal(next: string) {
		original = next;
	}
	export function getEditor(): MonacoDiffEditorInstance | undefined {
		return editor;
	}
	export function setLanguage(next: string) {
		language = next;
	}
	export function setTheme(next: string) {
		theme = next;
	}
	export function setReadOnly(next: boolean) {
		readOnly = next;
	}
</script>

<MonacoDiffEditor
	bind:editor
	bind:modified
	{original}
	{language}
	{readOnly}
	{theme}
	{workspace}
	{originalFile}
	{modifiedFile}
	{onready}
	class="host-diff"
/>

<style>
	:global(.host-diff) {
		height: 300px;
	}
</style>
