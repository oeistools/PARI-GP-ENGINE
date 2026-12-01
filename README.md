# PARI-GP-ENGINE

<p align="center">
  <img src="assets/logo.png" width="220"
       alt="PARI-GP-ENGINE: a Quarto engine for PARI/GP">
</p>

[![CI](https://github.com/oeistools/PARI-GP-ENGINE/actions/workflows/test.yml/badge.svg)](https://github.com/oeistools/PARI-GP-ENGINE/actions/workflows/test.yml)
[![Clean install](https://github.com/oeistools/PARI-GP-ENGINE/actions/workflows/clean-install.yml/badge.svg)](https://github.com/oeistools/PARI-GP-ENGINE/actions/workflows/clean-install.yml)
[![Release](https://github.com/oeistools/PARI-GP-ENGINE/actions/workflows/release.yml/badge.svg)](https://github.com/oeistools/PARI-GP-ENGINE/releases/latest)
[![Version](https://img.shields.io/github/v/release/oeistools/PARI-GP-ENGINE?label=version)](https://github.com/oeistools/PARI-GP-ENGINE/releases/latest)
[![Pages](https://github.com/oeistools/PARI-GP-ENGINE/actions/workflows/pages.yml/badge.svg)](https://oeistools.github.io/PARI-GP-ENGINE/)
[![Quarto](https://img.shields.io/badge/quarto-%E2%89%A5%201.9-2596be)](https://quarto.org)
[![PARI/GP](https://img.shields.io/badge/PARI%2FGP-%E2%89%A5%202.13-8b0000)](https://pari.math.u-bordeaux.fr/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Run [PARI/GP](https://pari.math.u-bordeaux.fr/) code inside [Quarto](https://quarto.org)
documents, and have it highlighted properly.

**[Documentation →](https://oeistools.github.io/PARI-GP-ENGINE/)**

This repository provides two things that fit together but can be used apart:

| Part | What it is |
| --- | --- |
| **Engine** | A Quarto [engine extension](https://quarto.org/docs/extensions/engine.html) that executes ` ```{gp} ` cells with the `gp` interpreter and puts the results in the rendered document. |
| **Highlighting** | A KDE/Skylighting syntax definition (`pari-gp.xml`) covering the PARI/GP 2.17 function set, applied automatically — no `syntax-definitions:` wiring needed. |

```{gp}
p = nextprime(10^30)
factor(p - 1)
```

| | |
| --- | --- |
| **Quarto** | 1.9 or newer |
| **PARI/GP** | 2.13 or newer — CI tests 2.13.3, 2.15.5, 2.17.3 and 2.19.1 |
| **Platforms** | Linux, macOS and Windows, all tested in CI (Windows since 0.3.0) |
| **Install** | `quarto add oeistools/PARI-GP-ENGINE` |
| **Licence** | MIT — gp is run as an external program, so its GPL does not reach this code |

## Requirements

- **Quarto ≥ 1.9** — engine extensions do not exist in earlier versions. -
  **PARI/GP ≥ 2.13** — the `gp` executable must be on your `PATH` (or named
  explicitly, see below). CI tests 2.13.3, 2.15.5, 2.17.3 and 2.19.1; the
  shipped `pari-gp.xml` lists the 2.17 function set, so on an older gp a
  handful of names it does not have are highlighted as functions anyway.
  Nothing else differs, and `make syntax` regenerates the list for whatever gp
  you have.

## Installing

```bash
quarto add oeistools/PARI-GP-ENGINE
```

Or clone the repository and run the installer, which checks the prerequisites
first and tells you exactly what is missing:

```bash
./install.sh            # Linux, macOS
install.cmd             # Windows (cmd or PowerShell)
./install.sh --check    # report only, install nothing
```

On Windows, `install.cmd` runs `install.ps1` whatever the PowerShell
execution policy: a stock Windows refuses to run `.ps1` scripts ("running
scripts is disabled on this system"), and `install.cmd` allows it for that
one run without changing any setting. `install.cmd -Check` reports only.

## Using it

Set `engine: pari-gp` in the front matter, then write ` ```{gp} ` cells:

````markdown
---
title: "Mersenne factors"
engine: pari-gp
format: html
---

```{gp}
M = 2^101 - 1
factor(M)
```
````

```bash
quarto render mersenne.qmd
```

### One session per document

Every cell in a document runs in **one** `gp` session, in order, so anything a
cell defines is still there in the next one:

````markdown
```{gp}
E = ellinit([0, -1, 1, -10, -20]);   \\ X_0(11)
```

```{gp}
E.disc
ellak(E, 7)
```
````

This also means gp's own conventions apply as usual: a statement ending in `;`
computes without printing, and one without `;` prints its value.

### Cell options

Written as `#|` comments at the top of a cell.

| Option | Default | Effect |
| --- | --- | --- |
| `eval` | `true` | Run the cell. `false` shows the code without running it. |
| `echo` | `true` | Show the source. |
| `output` | `true` | Show what gp printed. `asis` inserts it as raw markdown instead of a code block. |
| `error` | `false` | `true` renders gp errors into the document; `false` stops the render. |
| `include` | `true` | `false` drops the cell from the output entirely (it still runs). |
| `classes` | — | Extra CSS classes for the code block. |
| `filename` | — | Filename label above the code block. |
| `label` | — | Cell label; a `fig-…` label makes a figure cross-referenceable. |
| `fig-cap` | — | Figure caption. |
| `fig-alt` | — | Accessible description of a figure. |
| `fig-width` | — | CSS width for an inline SVG figure. |

````markdown
```{gp}
#| echo: false
#| output: asis
print("## A heading generated by gp")
```
````

### Document options

Everything under `pari-gp:` in the front matter, all optional:

```yaml
---
engine: pari-gp
pari-gp:
  path: gp              # gp executable, if it is not on PATH
  args: []              # extra arguments passed to gp
  stacksize: 32M        # parisize
  primelimit: 500000    # primelimit
  precision: 50         # realprecision, in decimal digits
  bitprecision: 128     # realbitprecision (alternative to precision)
  seriesprecision: 16   # seriesprecision
  timeout: 300          # seconds before the render gives up
  highlight: true       # inject the syntax definition automatically
  prelude: |            # gp code run once, before the first cell
    default(output, 0);
    read("mylib.gp");
  echo: true            # defaults for every cell in the document
  output: true
  error: false
---
```

### Inline code

`` `{gp} expr` `` in prose is evaluated and replaced by its value, at the point
where it appears — so it sees whatever the cells above it left behind:

```markdown
The prime is `{gp} p`, which has `{gp} #Str(p)` digits.
```

Inline code inside a fenced block is left alone, so a document can show the
syntax without it being evaluated.

### Figures

A cell whose output is an SVG document becomes a figure. gp returns SVG from
three functions:

| Function | Draws |
| --- | --- |
| `plothexport("svg", X = a, b, expr)` | a function of one variable |
| `plothrawexport("svg", xs, ys)` | points you computed yourself |
| `plotexport("svg", w)` | a drawing built with `plotinit` / `plotrecth` |

````markdown
```{gp}
#| label: fig-zeta
#| fig-cap: "Real part of zeta on the critical line"
plothexport("svg", T = 0, 50, real(zeta(1/2 + I*T)))
```
````

For HTML the SVG goes straight into the page; every other format gets a file in
the document's `_files` directory, referenced as an image. `ploth`, `plothraw`
and `plotdraw` draw to a screen device and so produce nothing during a render —
use the `…export` forms. `psploth` writes PostScript, which is not picked up.

### Caching

A long factorisation does not need recomputing on every render. Set `freeze`
and Quarto stores the result under `_freeze/`:

```yaml
---
engine: pari-gp
freeze: auto      # re-run only when the document changes
---
```

`freeze: true` never re-runs; `freeze: auto` re-runs when the source changes.
Quarto applies `freeze` only when it renders the whole project (`quarto
render` with no file name); `quarto render doc.qmd` always runs gp, and so
does rendering a document that is not in a project at all.
Commit `_freeze/` so the cache is shared with collaborators and CI — the paths
the engine stores in it are relative, so it replays on any machine.

### Errors

By default a PARI/GP error stops the render and reports the cell and the
message, which is what you want for a document that is supposed to be correct.
When the error *is* the point, ask for it:

````markdown
```{gp}
#| error: true
1/0
```
````

The session survives either way — gp keeps reading, so later cells still run.

Note that gp's `*** Warning:` lines (for instance when the stack has to grow)
are warnings, not errors: they are shown but never stop a render.

## Examples

`examples/` holds a numbered series, each document short and about one thing.
`make examples` renders all of them.

| | |
| --- | --- |
| [`hello.qmd`](examples/hello.qmd) | The smallest thing that works. |
| [`01-factorisation.qmd`](examples/01-factorisation.qmd) | Integers, divisors, and polynomials over $\mathbb{Q}$, $\mathbb{F}_p$, $\mathbb{Q}_p$ and a number field. |
| [`02-primes.qmd`](examples/02-primes.qmd) | Finding, counting, testing and looping over primes — twin primes and prime gaps below a million. |
| [`03-elliptic-curves.qmd`](examples/03-elliptic-curves.qmd) | $X_0(11)$: conductor, rank, torsion, $a_p$, and heights on a rank-one curve. |
| [`04-number-fields.qmd`](examples/04-number-fields.qmd) | Class groups, units, how primes split, Galois groups, and the nine Heegner discriminants. |
| [`05-zeta.qmd`](examples/05-zeta.qmd) | Special values, the critical line, `lfun`, and the Euler product. |
| [`06-plots.qmd`](examples/06-plots.qmd) | Every kind of figure the engine captures, with captions and cross-references. |
| [`number-theory.qmd`](examples/number-theory.qmd) | One longer tour, if you would rather read a single document. |

## Highlighting on its own

The syntax definition works with plain Pandoc and with Quarto documents that do
not use the engine at all. Tag a block `pari-gp` (or `gp`) and point Quarto at
the file:

````markdown
---
format:
  html:
    syntax-definitions:
      - _extensions/oeistools/pari-gp/pari-gp.xml
---

```pari-gp
forprime(p = 2, 100, print(p))
```
````

It covers comments (`\\ ...` and `/* ... */`), strings, numbers including hex
and floats, gp metacommands (`\p`, `\q`, `?fn`), member access (`E.disc`),
`default()` names, control flow, and every built-in function.

The definition is not written by hand: `tools/gen_xml.py` asks the installed
`gp` for its own function list, so it can be regenerated for a newer PARI/GP:

```bash
make syntax
```

### For editors: the function catalog

`make syntax` also writes two files for editors, from the same gp:

- [`catalog/pari-gp.json`](catalog/pari-gp.json): every built-in function
  with its signature and gp's short help (`?name`), plus the control-flow
  words, constants, defaults and member functions, for completion and hover
  help;
- [`catalog/pari-gp.tmLanguage.json`](catalog/pari-gp.tmLanguage.json): a
  TextMate grammar (scope `source.gp`) with the same word lists as
  `pari-gp.xml`, for VS Code and other editors that read TextMate grammars.

## Development

```bash
make build      # compile src/pari-gp.ts -> _extensions/pari-gp/pari-gp.js
make syntax     # regenerate pari-gp.xml and catalog/ from the installed gp
make test       # render the test documents and check the output
make examples   # render examples/
make check      # all of the above
make clean-install  # install the published release into an empty directory
make doctor     # report whether quarto and gp are usable
make docs       # render the documentation site into docs/_site
make docs-preview   # serve it with live reload
```

### Tests

`make test` renders everything under `tests/` and greps the output. It covers
execution, session state, cell options, errors, figures, inline code, freezing
and highlighting, and it asserts on the generated `pari-gp.xml` itself, because
`gen_xml.py` depends on what `gp` prints and has silently dropped whole
categories before.

`make clean-install` is separate, and is the only check that does not use the
repository: it runs `quarto add` in an empty directory outside it, then renders
a document that exercises execution, inline code, highlighting and a figure. By
default it installs the release named in `VERSION`, and `REF=--local`
installs the working tree instead, which is what CI does on every push.
[`clean-install.yml`](.github/workflows/clean-install.yml) runs the published
form once a week, so a release broken by a newer Quarto or PARI/GP is noticed
here rather than by whoever installs next, and `release.yml` runs it against
each tag as it is published.

CI also runs the whole suite against PARI/GP 2.13, 2.15 and 2.17 from
conda-forge, regenerating the syntax definition on each so that both halves of
the project are checked against the gp they claim to support.

### The documentation site

`docs/` is a Quarto website that uses the extension on every page, so a broken
engine breaks the site build. `docs/_extensions` is a symlink to the
repository's own `_extensions`, which is how a nested Quarto project finds it.
[`pages.yml`](.github/workflows/pages.yml) renders it and deploys to GitHub
Pages on every push to `main` that touches `docs/`, `src/` or `_extensions/`.

The engine is written in TypeScript against the types Quarto ships, and
compiled with `quarto call build-ts-extension`. The compiled
`_extensions/pari-gp/pari-gp.js` is committed, because that is the file Quarto
actually loads when someone installs the extension.

### How execution works

Quarto's engine API hands the engine the whole document and takes back
markdown. So the engine collects the code of every cell, joins it into a single
gp script with a sentinel `print()` after each cell, runs that script through
one `gp -q -f` process, and splits the combined output back apart on the
sentinels.

gp's stderr is merged into its stdout **by the shell** rather than by reading
two pipes. That is deliberate: a gp error is reported *between* two results of
the same cell, and only the merge preserves that position. A sentinel after the
start-up code keeps gp's own chatter out of the first cell.

### Continuous integration

- [`test.yml`](.github/workflows/test.yml) runs on every push and pull request,
  on Linux and macOS: it installs PARI/GP and Quarto, checks the prerequisites,
  rebuilds the engine from TypeScript and **fails if the committed
  `pari-gp.js` is out of date**, then runs the tests, renders the examples and
  installs the working tree as an extension. A second job in the same workflow
  runs the suite against PARI/GP 2.13.3, 2.15.5, 2.17.3 and 2.19.1 from
  conda-forge, regenerating `pari-gp.xml` from each.
- [`clean-install.yml`](.github/workflows/clean-install.yml) installs the
  *published* release with `quarto add` and renders with it, once a week —
  which is what would notice a release broken by a newer Quarto or PARI/GP
  long after it was cut. `release.yml` does the same check on the tag it has
  just published.
- [`release.yml`](.github/workflows/release.yml) runs when a `v*` tag is
  pushed: it rebuilds the engine, runs the tests and the examples, checks that
  the tag agrees with `VERSION`, `_extension.yml` and `CITATION.cff`, builds
  the archives and publishes a GitHub release with that version's changelog
  section.
- [`pages.yml`](.github/workflows/pages.yml) renders `docs/` and deploys it,
  as described above.

### Releasing

```bash
make bump-version V=0.2.0   # update VERSION, _extension.yml, CITATION.cff
# write the 0.2.0 section in CHANGELOG.md, then commit
make release-check          # verify everything agrees before tagging
make tag                    # tag v0.2.0 and push it — CI publishes the release
```

`make package` builds the release archives locally into `dist/` if you want to
inspect them first.

## Limitations

- Quarto allows **one engine per document**, so a document using `pari-gp`
  cannot also run `{python}` or `{r}` cells. This is a Quarto restriction, not
  one of this extension.
- Only SVG plots are captured. PostScript output (`psploth`) is not.
- gp's output formatting is whatever gp does; there is no LaTeX/TeX output
  mode yet, though `prelude` lets you set gp's `output` default by hand.

## Related work

- [sukamenev/kate-pari-gp](https://github.com/sukamenev/kate-pari-gp) — a Kate/KDE syntax definition for PARI/GP.
- [DavidAyotte/pari-gp-lang](https://github.com/DavidAyotte/pari-gp-lang) — PARI/GP syntax highlighting for VS Code.
- [CRGreathouse/PARI-extensions](https://github.com/CRGreathouse/PARI-extensions) — PARI/GP extensions, including highlighting material.
- [Quarto engine extensions](https://quarto.org/docs/extensions/engine.html) — the API this builds on.

## License

(c) Enrique Pérez Herrero. MIT, see [LICENSE](LICENSE). PARI/GP itself is GPL
software by the PARI Group; this extension drives `gp` as an external program
and neither includes nor links against it.

## Citing

See [CITATION.cff](CITATION.cff), or use GitHub's "Cite this repository" button.
