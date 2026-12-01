# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/).

## [Unreleased]

### Changed

- The README shows five badges (version, CI, Quarto, licence,
  documentation): no badges for the release and Pages workflows or the
  technologies, which the text already explains.
- Every text file keeps to 79 characters per line and 72 in comments and
  docstrings; `make lint` and CI check it (`tools/check_widths.py`), and the
  TypeScript is in `deno fmt` format at that width. Nothing changes for
  users: the generated syntax definition and catalog are identical.

## [0.3.0] - 2026-12-01

LaTeX output, structured diagnostics, export to JSON and CSV, a function
catalog for editors and a tested Windows path, plus the fixes they brought.

### Added

- LaTeX output (decision of the user, 2026-11-30). `#| output: latex` shows a
  cell's last result as a formula, and `tex(x)`, a function every session now
  has, shows any value as one, in a cell (display maths) or inline in prose
  (`` `{gp} tex(1/3)` ``). Both come from gp's `strtex()`, with matrices
  turned into a `pmatrix` environment and PARI's `\*` dropped, so the result
  works with MathJax and in a PDF. A new test case covers both.
- A cell's output is split by kind, in order: what gp printed, its warnings
  (`.cell-output-stderr`, as Quarto shows warnings) and its errors
  (`.cell-output-error`). Before, one error turned the whole output into an
  error block, results included. `warning: false` (cell or document) hides
  gp's warnings.
- A function catalog for editors (decision of the user, 2026-11-30): `make
  syntax` also writes `catalog/pari-gp.json`, every built-in function with its
  signature and gp's short help, and `catalog/pari-gp.tmLanguage.json`, a
  TextMate grammar (`source.gp`) with the same word lists as `pari-gp.xml`.
  `tools/gen_catalog.py` asks gp for all the help in one session.
- `#| export: file.json` or `file.csv` writes the value of a cell's last
  statement to a file next to the document (decision of the user,
  2026-11-30). In JSON, integers a JavaScript number cannot hold exactly,
  reals, fractions and polynomials are strings in gp's notation, so nothing
  loses precision; a matrix is an array of its rows. The conversion runs in
  gp, through helpers named with the run's nonce.

### Changed

- Invalid front-matter options stop the render with a message naming the
  option, instead of being ignored silently: `timeout` must be a positive
  number of seconds, the precisions positive whole numbers, and `stacksize`
  and `primelimit` sizes such as `64M`. A size that is not one (it went into a
  gp string as it was) can no longer inject gp code. Documented in the options
  page, with which precision holds when both are given.
- `tools/gen_xml.py` runs gp without `sh -c`: Python merges the error stream
  itself, so the generator no longer needs a POSIX shell (a step towards
  Windows). The syntax definition it writes is unchanged. The engine keeps its
  shell, for `2>&1` only: Deno cannot give gp's two streams one pipe, and only
  one pipe keeps each error next to the cell that raised it.
- CI also tests PARI/GP 2.19.1, the stable release since November 2026
  (conda-forge has builds for Linux, macOS and Windows).
- CI runs on Windows too: PARI/GP 2.19.1 from conda-forge, `install.ps1
  -Check` and the whole test suite through the engine's `cmd` path, which no
  runner had exercised before.
- `tools/gen_xml.py` takes the function list from `? *` (every function, in
  one query) and `?.`, instead of walking help topics 1 to 17: gp 2.19
  renumbered its topics, and the walk lost elliptic curves, L-functions and
  modular forms there. A gp without `? *` falls back to the topics, read from
  its own `?` list. The list for 2.17 is unchanged, and it takes 2 gp runs
  instead of 19. The test that renders a large
  script builds it with `paste` instead of `seq -s,`, which on macOS ends the
  list with a comma.

- The documentation site no longer loads Google Fonts.

### Fixed

- `install.ps1` failed on a stock Windows, whose PowerShell execution policy
  refuses to run `.ps1` scripts. `install.cmd` runs it for that one run
  without changing any setting; CI now checks it with Windows PowerShell 5.1
  under a Restricted policy, as well as `install.ps1` with PowerShell 7.
- `install.ps1` reported that gp "did not evaluate 6*7" under Windows
  PowerShell 5.1, the one Windows ships: 5.1 re-encodes text piped into a
  program, and gp saw an invalid token. The check now gives gp its input in
  a file. Found by the same CI step.

- `install.ps1 -Check` never ran gp: in PowerShell `gp` is a built-in alias
  of `Get-ItemProperty`, which `Get-Command gp` finds first, so the check
  failed with "Cannot find path ...\--version" on every Windows machine. It
  now looks for the application only. Found by the new Windows CI job; the
  engine itself was not affected, since it starts gp through `cmd`.
- On Windows the engine could not start gp at all: Deno escaped the quotes
  of the `cmd` command line as `\"`, which `cmd` does not understand, so it
  looked for a program called `\"gp\"` and every document failed with "PARI/GP
  not found". The command line now goes to `cmd` unescaped. Windows support
  had been implemented but never run; the new CI job is what showed it.
- Two more Windows bugs the CI job found. The syntax definition was handed
  to Pandoc as `/D:/...` (the pathname of a `file://` URL), which it cannot
  open, so no document rendered; drive letters are now also compared without
  case. And a cell past `timeout` hung the render: killing `cmd` left gp, its
  child, running with the output pipe open; the engine now kills the whole
  process tree (`taskkill /T /F`), and gives up waiting for gp's output a
  few seconds after the timeout, so the render always ends.
- A document whose gp script is larger than the pipe (about 64 kB) and whose
  cells print a lot hung until the timeout: the engine wrote the whole script
  before reading gp's output, while gp, its output pipe full, had stopped
  reading. The engine now reads while it writes. A new test renders a 170 kB
  script with 170 kB of output.
- A cell that ran past `timeout` was reported as "PARI/GP exited before the end
  of the document", which blamed an unbalanced cell: killing gp ends its output
  instead of raising an error. It is now reported as the timeout it is.

## [0.2.2] — 2026-09-25

One fix to the engine, for inline code, and a freeze test that can now fail.

### Fixed

- The freeze test could not fail. It rendered a single file, which Quarto
  always executes whatever `freeze` says, and the value it compared came from
  gp's `random()`, which starts from the same seed every session, so the
  re-execution printed the same number. `tests/freeze/` is now a project of
  its own, rendered whole, and seeds from the clock. The check that the
  cached syntax-definition path is not absolute was vacuous too: it grepped
  for a pattern that the pretty-printed JSON splits across lines.
- A code span that shows a fence in prose, such as `` ` ```{gp} ` ``, was taken
  for an inline expression and replaced by nothing. An inline expression now
  needs a lone opening backtick and whitespace after `{gp}`, as in Quarto.
- The README and the options page now say that `freeze` applies only when
  the whole project is rendered.

## [0.2.1] — 2026-09-23

A CI-only release. Nothing that `quarto add` installs has changed since
0.2.0: the engine, the syntax definition and the manifest are byte for byte
the same apart from the version number.

### Fixed

- The clean-install check now really does run against every release. Its
  `on: release` trigger could never fire, because `release.yml` creates the
  release with `GITHUB_TOKEN` and GitHub does not start workflow runs from
  `GITHUB_TOKEN` events; the check is now a `verify-install` job inside
  `release.yml`, where it runs on the tag just published. The weekly run,
  which is the one that catches a release going stale, was never affected.

## [0.2.0] — 2026-09-23

The last release: see `PLAN.md` for what was finished and what was left.

### Added

- **A clean-install test.** `tests/clean-install.sh` runs `quarto add` in an
  empty directory outside the repository and renders a document that uses
  execution, inline code, highlighting and a figure — the check that was done
  by hand for 0.1.0. `make clean-install` runs it against the release named in
  `VERSION`, `REF=--local` against the working tree. CI runs the local form on
  every push, and the published form on every release and once a week.
- **Assertions on the syntax definition.** The suite now checks that the
  generated `pari-gp.xml` still contains `nextprime`, `factor`, `bnfinit`,
  `ellinit`, `mfinit` and `lfun` and has not shrunk, and a new
  `tests/cases/highlight.qmd` checks that `\p`, `?factor`, `E.disc`, `0xFF`,
  `1.23e-10`, `\\` comments, `/* */` comments and string escapes all still
  highlight.
- **A PARI/GP version matrix in CI.** The suite also runs against PARI/GP
  2.13.3, 2.15.5 and 2.17.3 from conda-forge, regenerating the syntax
  definition from each. (conda-forge has no 2.16.) This establishes 2.13 as
  the supported floor, where the README previously implied 2.17.
- **A numbered series of examples.** `examples/01-factorisation` through
  `06-plots`: factorisation over four different rings, primes, `X_0(11)`,
  class groups and prime splitting, zeta and `lfun`, and every kind of figure
  the engine captures. `hello.qmd` and the longer `number-theory.qmd` tour
  stay where they were.
- **A compatibility card** at the top of the README — Quarto, PARI/GP,
  platforms, install line, licence — and a single compact options table
  (option, scope, default) opening `docs/options.qmd`.
- **A logo**, in `assets/`: the full mark in the README and on the docs home
  page, a cropped icon in the navbar and as the favicon. `docs/assets` is a
  symlink to `../assets`, as `docs/_extensions` already was.
- `make bump-version` now sets `date-released` in `CITATION.cff`, and
  `make release-check` fails when it disagrees with the date on the
  changelog section — it was previously neither written nor checked.

### Fixed

- The PARI/GP version badge, `Requirements`, `docs/index.qmd` and
  `docs/highlighting.qmd` said 2.17 where the engine in fact works from 2.13.
  The 2.17 that remains is the function set the shipped `pari-gp.xml` lists,
  which is a different claim and is now stated as one.
- `mamba-org/setup-micromamba` moved to v3, clearing the last Node 20
  deprecation warning in CI.
- `tests/cases/*.md`, the gfm output of the figure test, is no longer reported
  as an untracked file, and `/_freeze/` is listed once in `.gitignore` rather
  than twice.

## [0.1.0] — 2026-09-22

First release.

### Added

#### Executing PARI/GP

- A Quarto engine extension (`engine: pari-gp`) that executes ` ```{gp} `
  cells with the `gp` interpreter. All cells of a document share one gp
  session, so state carries from one cell to the next.
- **Cell options**: `eval`, `echo`, `output` (including `output: asis`),
  `error`, `include`, `classes`, `filename`, `label`, `fig-cap`, `fig-alt`
  and `fig-width`.
- **Document options** under `pari-gp:`: `path`, `args`, `stacksize`,
  `primelimit`, `precision`, `bitprecision`, `seriesprecision`, `timeout`,
  `prelude`, `highlight`, and document-wide defaults for the cell options.
- **Inline code**: `` `{gp} expr` `` in prose is evaluated in document order
  and replaced by its value. Occurrences inside fenced blocks are left alone.
- **Errors**: a gp error stops the render by default with a message naming the
  cell, or is rendered into the document with `#| error: true`. gp
  `*** Warning:` lines are never treated as errors.
- **Caching**: `freeze: auto` and `freeze: true` work — a frozen document is
  not re-executed. What the engine stores in `_freeze/` is relative to the
  document, so the cache replays on another machine and in CI.

#### Figures

- A cell whose output is an SVG document becomes a figure, which covers every
  gp function that returns SVG: `plothexport`, `plothrawexport` and
  `plotexport`. Captions, alt text, width and `fig-` labels for
  cross-references are honoured.
- HTML formats get the SVG inline; every other format gets a file in the
  document's `_files` directory, referenced as an image.

#### Highlighting

- A KDE/Skylighting syntax definition covering the function set of PARI/GP
  2.17, plus comments, strings, numbers, metacommands, member access and
  `default()` names. The engine passes it to Pandoc itself, so a document
  needs no `syntax-definitions:` entry.
- `tools/gen_xml.py` regenerates it by asking the installed `gp` for its own
  function list (`make syntax`).

#### Getting it and working on it

- **Installers**: `install.sh` and `install.ps1`, which check Quarto (>= 1.9)
  and PARI/GP before installing and report precisely what is missing.
- **Makefile**: `build`, `syntax`, `test`, `examples`, `docs`, `check`,
  `doctor`, `lint`, `fmt`, `package`, `release-check`, `tag`, `clean` and
  `bump-version`.
- **Documentation site** under `docs/`, a Quarto website that uses the engine
  on every page, published to GitHub Pages.
- **Tests**: `tests/run-tests.sh` renders test documents and checks the
  output — 32 checks, including that an unhandled gp error makes the render
  fail and that a frozen document is not re-executed.
- **CI**: tests on Linux and macOS, markdownlint, ruff, and a check that the
  committed `pari-gp.js` matches its TypeScript source. A `v*` tag builds the
  release archives and publishes the release.

[Unreleased]: https://github.com/oeistools/PARI-GP-ENGINE/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/oeistools/PARI-GP-ENGINE/releases/tag/v0.2.2
[0.2.1]: https://github.com/oeistools/PARI-GP-ENGINE/releases/tag/v0.2.1
[0.2.0]: https://github.com/oeistools/PARI-GP-ENGINE/releases/tag/v0.2.0
[0.1.0]: https://github.com/oeistools/PARI-GP-ENGINE/releases/tag/v0.1.0
