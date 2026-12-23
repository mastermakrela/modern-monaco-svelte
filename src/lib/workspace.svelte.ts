import { NotFoundError, type Workspace } from 'modern-monaco/workspace';
import type { IDisposable } from './types.js';

/** The subset of modern-monaco's `FileSystem` needed to list files. */
interface ListableFileSystem {
	readDirectory(dir: string): Promise<[string, number][]>;
}

/**
 * Normalizes a workspace location to a bare file path: `file:///` URIs (as
 * stored by `workspace.history`) become `src/main.ts`-style paths; plain
 * paths just lose their leading slash.
 */
export function workspacePath(uriOrPath: string): string {
	if (uriOrPath.startsWith('file://')) {
		return decodePathname(encodePathname(uriOrPath)).replace(/^\//, '');
	}
	return uriOrPath.replace(/^\//, '');
}

/** The form modern-monaco stores: percent-encoded, with a leading slash. */
function encodePathname(uriOrPath: string): string {
	return new URL(uriOrPath, 'file:///').pathname;
}

/**
 * Decodes a pathname for display. Names that would no longer point at the same
 * file once decoded (`100%.md`, `a%23b.md`) stay as stored.
 */
function decodePathname(pathname: string): string {
	try {
		const decoded = decodeURIComponent(pathname);
		return encodePathname(decoded) === encodePathname(pathname) ? decoded : pathname;
	} catch {
		return pathname;
	}
}

/** Whether `path` is `parent` or lies somewhere below it. */
function isWithin(path: string, parent: string): boolean {
	return path === parent || path.startsWith(`${parent}/`);
}

/**
 * Deletes `path` and everything below it, entry by entry: modern-monaco's own
 * recursive delete matches by string prefix, so deleting `src` would take
 * `src.config.ts` and `src-old/` along.
 */
async function deleteTree(fs: Workspace['fs'], path: string): Promise<void> {
	if ((await fs.stat(path)).type === 2) {
		for (const [name] of await fs.readDirectory(path)) {
			await deleteTree(fs, `${path}/${name}`);
		}
	}
	await fs.delete(path);
}

/** Whether `path` currently exists in `fs` (`false` rather than throwing when it's absent). */
async function pathExists(fs: Workspace['fs'], path: string): Promise<boolean> {
	try {
		await fs.stat(path);
		return true;
	} catch (err) {
		if (err instanceof NotFoundError) return false;
		throw err;
	}
}

/**
 * Recursively lists all file paths in a workspace filesystem (sorted,
 * without a leading slash).
 */
export async function listWorkspaceFiles(
	fs: ListableFileSystem,
	dir: string = '/'
): Promise<string[]> {
	const entries = await fs.readDirectory(dir);
	const files: string[] = [];
	for (const [filename, type] of entries) {
		const path = dir === '/' ? filename : `${dir}/${filename}`;
		if (type === 2) {
			try {
				files.push(...(await listWorkspaceFiles(fs, path)));
			} catch (err) {
				// the directory was removed or renamed while the scan was running
				if (!(err instanceof NotFoundError)) throw err;
			}
		} else if (type === 1) {
			files.push(decodePathname(`/${path}`).slice(1));
		}
	}
	return files.sort();
}

/**
 * Reactive view of a workspace for building file trees, tab bars, etc. —
 * `files` tracks the filesystem (via `fs.watch`) and `current` tracks
 * `workspace.history`.
 *
 * Browser-only (workspaces live in IndexedDB); construct it where the
 * workspace is constructed. Call `dispose()` when done — or rely on
 * component teardown via `$effect`/`onDestroy` in the owning component.
 *
 * Pair with `<MonacoEditor {workspace} file={state.current} followHistory>`:
 * `open()` pushes a history entry, the editor follows it, and `current`
 * highlights the open file.
 */
export class WorkspaceState implements IDisposable {
	#workspace: Workspace;
	#cleanups: (() => void)[] = [];
	#refreshing: Promise<void> | undefined;
	#rescan = false;

	/** All file paths in the workspace (sorted), kept fresh via `fs.watch`. */
	files: string[] = $state([]);
	/** The current file from `workspace.history`. */
	current: string | undefined = $state(undefined);

	constructor(workspace: Workspace) {
		this.#workspace = workspace;
		const initial = workspace.history.state.current || workspace.entryFile;
		this.current = initial ? workspacePath(initial) : undefined;

		void this.refresh();
		this.#cleanups.push(
			workspace.fs.watch('/', { recursive: true }, (kind: 'create' | 'modify' | 'remove') => {
				if (kind === 'create' || kind === 'remove') void this.refresh();
			}),
			workspace.history.onChange((state: { readonly current: string }) => {
				if (state.current) this.current = workspacePath(state.current);
			})
		);
	}

	get workspace(): Workspace {
		return this.#workspace;
	}

	/**
	 * Re-reads the file list from the filesystem. Concurrent calls share one
	 * loop; a call that lands mid-scan makes it scan once more, so a change
	 * made after the running scan read the directory is never missed.
	 */
	refresh(): Promise<void> {
		if (this.#refreshing) {
			this.#rescan = true;
			return this.#refreshing;
		}
		return (this.#refreshing = (async () => {
			try {
				do {
					this.#rescan = false;
					this.files = await listWorkspaceFiles(this.#workspace.fs);
				} while (this.#rescan);
			} finally {
				this.#refreshing = undefined;
			}
		})());
	}

	/** Opens a file by pushing it onto the workspace history. */
	open(path: string): void {
		const target = workspacePath(path);
		if (workspacePath(this.#workspace.history.state.current ?? '') !== target) {
			this.#workspace.history.push(target);
		}
		this.current = target;
	}

	/**
	 * Creates a new file (and any missing parent directories), then opens it.
	 * Throws if `path` already exists — use `workspace.fs.writeFile` directly
	 * to overwrite intentionally.
	 */
	async create(path: string, content: string = ''): Promise<void> {
		const target = workspacePath(path);
		const fs = this.#workspace.fs;
		const slashIndex = target.lastIndexOf('/');
		const dir = slashIndex === -1 ? '' : target.slice(0, slashIndex);

		// independent checks — run them concurrently instead of round-tripping twice
		const [targetExists, dirExists] = await Promise.all([
			pathExists(fs, target),
			dir ? pathExists(fs, dir) : Promise.resolve(true)
		]);
		if (targetExists) throw new Error(`File already exists: ${target}`);
		if (dir && !dirExists) await fs.createDirectory(dir);

		await fs.writeFile(target, content);
		this.open(target);
	}

	/**
	 * Renames/moves a file or directory, fixing up `current` and
	 * `workspace.history` in place when the open file moved with it.
	 */
	async rename(
		oldPath: string,
		newPath: string,
		options: { overwrite?: boolean } = {}
	): Promise<void> {
		const from = workspacePath(oldPath);
		const to = workspacePath(newPath);
		const fs = this.#workspace.fs;
		if (options.overwrite) {
			await fs.stat(from); // a missing source must not cost the target
			// clearing the target would delete the source with it
			if (from === to) return;
			if (isWithin(from, to)) throw new Error(`Cannot replace ${to} with its own ${from}`);
			if (await pathExists(fs, to)) await deleteTree(fs, to);
		}
		await fs.rename(from, to, { overwrite: false });

		if (this.current !== undefined && isWithin(this.current, from)) {
			this.current = to + this.current.slice(from.length);
			this.#workspace.history.replace(this.current);
		}
	}

	/**
	 * Deletes a file (or, with `recursive`, a directory). If the open file went
	 * with it, `current` moves to wherever `workspace.history.back()` lands (if
	 * that file still exists) or otherwise the first remaining file.
	 */
	async remove(path: string, options: { recursive?: boolean } = {}): Promise<void> {
		const target = workspacePath(path);
		const fs = this.#workspace.fs;
		await (options.recursive ? deleteTree(fs, target) : fs.delete(target, { recursive: false }));
		if (this.current === undefined || !isWithin(this.current, target)) return;

		const history = this.#workspace.history;
		history.back();
		await this.refresh();

		const backTarget = workspacePath(history.state.current ?? '');
		this.current = backTarget && this.files.includes(backTarget) ? backTarget : this.files[0];
	}

	dispose(): void {
		this.#cleanups.forEach((cleanup) => cleanup());
		this.#cleanups = [];
	}
}
