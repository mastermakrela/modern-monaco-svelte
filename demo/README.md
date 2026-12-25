# modern-monaco-svelte demo

A small SvelteKit app showcasing the library, built as a fully static site for GitHub Pages.

The pages are listed in [`src/lib/nav.ts`](./src/lib/nav.ts).

`modern-monaco-svelte` is a Vite alias for the library source in `../src/lib`, so there is no library build step and edits there show up live. The library's own dependencies must be installed, because its `tsconfig.json` applies to those files:

```sh
bun install       # in the repo root
cd demo
bun install
bun run dev       # http://localhost:5173
```

## Static build / deploy

```sh
bun run build     # outputs to demo/build (adapter-static)
```

For GitHub Pages the site is served from a sub-path, so set the base path at build time:

```sh
BASE_PATH=/modern-monaco-svelte bun run build
```

The `.github/workflows/deploy-demo.yml` workflow does this automatically on pushes to `main` (build the demo with `BASE_PATH` → deploy to Pages). Enable it under **Settings → Pages → Source: GitHub Actions** in the repository.
