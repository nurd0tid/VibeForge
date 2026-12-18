# .fig import fixtures (Track A)

Real Figma-format files used by `desktop/fig-import.test.cjs` and `scripts/desktop-fig-import-e2e.mjs`.
They are untrusted input: only VibeForge's own parser (`desktop/fig-kiwi.cjs`) reads them. They are test data, not
shipped in the app.

| File | Source | Commit | SHA-256 | License |
|---|---|---|---|---|
| `openfig-medium-complex.fig` | https://github.com/OpenFig-org/openfig-cli/blob/87c7f277bcea2be630ceab66d0fd5bcd48dbf31a/test/fixtures/figs/reference/medium-complex.fig (a real Figma export, format version 106) | `87c7f277` | `5126634984cb7a441c8c12583f0cef916cf01dee8084c107a2d6abf75b54928e` | MIT, Copyright (c) 2026 OpenFig Contributors |
| `openpencil-checkout.fig` | https://github.com/open-pencil/open-pencil/blob/a8d03625a7332a7d4d2111230f120be07fd9d2b7/packages/docs/developers/comark/checkout.fig | `a8d03625` | `64105ec5f9baf55151e6f4f784e5ab5fb73322f94aca115e2b17d0636b9b033a` | MIT, Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors |

Also tried, not committed: `public/demo.fig` from open-pencil (commit `9de0016b`, MIT, SHA-256
`08bab1969ed5557c88546a508cafb990fe1f179f4be3c0ff5d4c211d485c07d7`, 868 layers, 4 embedded images). It imports
cleanly, but the provenance of its embedded photos is not documented upstream, so it is not redistributed here.
`openfig-core` fixtures were not used: that repository has no license.

Both upstream licenses are MIT:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
> persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

"Figma" is a trademark of Figma, Inc. VibeForge is not affiliated with or endorsed by Figma.
