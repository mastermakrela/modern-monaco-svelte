import { Workspace } from 'modern-monaco';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceState, workspacePath } from '../../lib/workspace.svelte.js';

// Each test gets its own workspace — a unique name keeps runs isolated from
// previously persisted IndexedDB state.
function createWorkspace(initialFiles: Record<string, string>, entryFile: string) {
	return new Workspace({
		name: `test-write-${crypto.randomUUID()}`,
		initialFiles,
		entryFile
	});
}

describe('WorkspaceState write helpers', () => {
	it('create() makes missing parent directories and opens the file', async () => {
		const workspace = createWorkspace({ 'a.md': '# a' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toContain('a.md'));

			await state.create('nested/deep/new.md', '# new');

			expect(state.current).toBe('nested/deep/new.md');
			expect(await workspace.fs.readTextFile('nested/deep/new.md')).toBe('# new');
			await vi.waitFor(() => expect(state.files).toContain('nested/deep/new.md'));
		} finally {
			state.dispose();
		}
	});

	it('create() at the top level does not create a spurious directory entry', async () => {
		const workspace = createWorkspace({ 'a.md': '# a' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toContain('a.md'));

			await state.create('new.md', '# new');

			expect(state.current).toBe('new.md');
			expect(await workspace.fs.readTextFile('new.md')).toBe('# new');
			await vi.waitFor(() => expect(state.files).toContain('new.md'));
			expect(state.files).toEqual(['a.md', 'new.md']);
			const entries = await workspace.fs.readDirectory('/');
			expect(entries.map(([name]: [string, number]) => name).sort()).toEqual(['a.md', 'new.md']);
		} finally {
			state.dispose();
		}
	});

	it('create() rejects when the path already exists', async () => {
		const workspace = createWorkspace({ 'a.md': '# a' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toContain('a.md'));

			await expect(state.create('a.md', 'clobber')).rejects.toThrow();
			expect(await workspace.fs.readTextFile('a.md')).toBe('# a');
		} finally {
			state.dispose();
		}
	});

	it('rename() of the open file updates current and history', async () => {
		const workspace = createWorkspace({ 'a.md': '# a', 'b.md': '# b' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toContain('a.md'));
			state.open('a.md');

			await state.rename('a.md', 'renamed.md');

			expect(state.current).toBe('renamed.md');
			expect(workspacePath(workspace.history.state.current)).toBe('renamed.md');
			await vi.waitFor(() => expect(state.files).toContain('renamed.md'));
			expect(state.files).not.toContain('a.md');
		} finally {
			state.dispose();
		}
	});

	it('rename() of a file that is not open leaves current untouched', async () => {
		const workspace = createWorkspace({ 'a.md': '# a', 'b.md': '# b' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toContain('b.md'));
			state.open('a.md');

			await state.rename('b.md', 'renamed-b.md');

			expect(state.current).toBe('a.md');
			await vi.waitFor(() => expect(state.files).toContain('renamed-b.md'));
		} finally {
			state.dispose();
		}
	});

	it('remove() of the open file switches current to a remaining file', async () => {
		const workspace = createWorkspace({ 'a.md': '# a', 'b.md': '# b' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toContain('b.md'));
			state.open('b.md');

			await state.remove('b.md');

			await vi.waitFor(() => expect(state.files).not.toContain('b.md'));
			expect(state.current).not.toBe('b.md');
			expect(state.current).toBeDefined();
			expect(state.files).toContain(state.current);
		} finally {
			state.dispose();
		}
	});

	it('remove() of a file that is not open leaves current untouched', async () => {
		const workspace = createWorkspace({ 'a.md': '# a', 'b.md': '# b' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toContain('b.md'));
			state.open('a.md');

			await state.remove('b.md');

			expect(state.current).toBe('a.md');
			await vi.waitFor(() => expect(state.files).not.toContain('b.md'));
		} finally {
			state.dispose();
		}
	});

	it('remove() of a directory leaves siblings that share its name as a prefix', async () => {
		const workspace = createWorkspace(
			{ 'src/deep/main.ts': '1', 'src.config.ts': '2', 'src-old/main.ts': '3' },
			'src.config.ts'
		);
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toHaveLength(3));

			await state.remove('src', { recursive: true });
			await state.refresh();

			expect(state.files).toEqual(['src-old/main.ts', 'src.config.ts']);
			expect(await workspace.fs.readTextFile('src-old/main.ts')).toBe('3');
			await expect(workspace.fs.stat('src')).rejects.toThrow();
		} finally {
			state.dispose();
		}
	});

	it('remove() of a non-empty directory still requires recursive', async () => {
		const workspace = createWorkspace({ 'src/main.ts': '1' }, 'src/main.ts');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toHaveLength(1));

			await expect(state.remove('src')).rejects.toThrow();
			expect(await workspace.fs.readTextFile('src/main.ts')).toBe('1');
		} finally {
			state.dispose();
		}
	});

	it('remove() of the directory holding the open file moves current off it', async () => {
		const workspace = createWorkspace({ 'a.md': '# a', 'docs/b.md': '# b' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toHaveLength(2));
			state.open('docs/b.md');

			await state.remove('docs', { recursive: true });

			expect(state.current).toBe('a.md');
		} finally {
			state.dispose();
		}
	});

	it('rename() of the directory holding the open file updates current and history', async () => {
		const workspace = createWorkspace({ 'a.md': '# a', 'docs/b.md': '# b' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toHaveLength(2));
			state.open('docs/b.md');

			await state.rename('docs', 'notes');

			expect(state.current).toBe('notes/b.md');
			expect(workspacePath(workspace.history.state.current)).toBe('notes/b.md');
		} finally {
			state.dispose();
		}
	});

	it('rename() over a directory leaves siblings that share its name as a prefix', async () => {
		const workspace = createWorkspace(
			{ 'next/a.ts': 'new', 'src/a.ts': 'old', 'src.config.ts': 'config' },
			'src.config.ts'
		);
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toHaveLength(3));

			await state.rename('next', 'src', { overwrite: true });
			await state.refresh();

			expect(state.files).toEqual(['src.config.ts', 'src/a.ts']);
			expect(await workspace.fs.readTextFile('src/a.ts')).toBe('new');
		} finally {
			state.dispose();
		}
	});

	it('rename() to the same path keeps the file', async () => {
		const workspace = createWorkspace({ 'a.md': '# a' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await vi.waitFor(() => expect(state.files).toHaveLength(1));

			await state.rename('a.md', '/a.md', { overwrite: true });

			expect(await workspace.fs.readTextFile('a.md')).toBe('# a');
		} finally {
			state.dispose();
		}
	});

	it('lists names with spaces and non-ASCII characters the way current reports them', async () => {
		const workspace = createWorkspace({ 'a.md': '# a' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			await state.create('mój folder/my notes.md', '# notes');
			await state.refresh();

			expect(state.current).toBe('mój folder/my notes.md');
			expect(state.files).toContain('mój folder/my notes.md');
		} finally {
			state.dispose();
		}
	});

	it('open() accepts a leading slash', async () => {
		const workspace = createWorkspace({ 'a.md': '# a', 'b.md': '# b' }, 'a.md');
		const state = new WorkspaceState(workspace);
		try {
			state.open('/b.md');
			expect(state.current).toBe('b.md');
		} finally {
			state.dispose();
		}
	});
});
