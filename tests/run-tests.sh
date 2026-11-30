#!/usr/bin/env bash
# (c) PARI-GP-ENGINE 2026
# The expected markers contain literal backticks and $ (code spans, gp
# and TeX), so they are single-quoted on purpose.
# shellcheck disable=SC2016
# Render every test document and check the output for the expected markers.
#
#   ./tests/run-tests.sh          run all tests
#   ./tests/run-tests.sh state    run tests whose name matches "state"
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
FILTER="${1:-}"
PASS=0; FAIL=0

red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }

# check <file> <present|absent> <pattern> <description>
check() {
  local file="$1" mode="$2" pat="$3" desc="$4"
  if grep -qF -- "$pat" "$file"; then found=yes; else found=no; fi
  if { [ "$mode" = present ] && [ "$found" = yes ]; } ||
     { [ "$mode" = absent ]  && [ "$found" = no  ]; }; then
    green "  PASS  $desc"; PASS=$((PASS+1))
  else
    red   "  FAIL  $desc (expected $mode: $pat)"; FAIL=$((FAIL+1))
  fi
}

render() {
  local qmd="$1"
  if ! quarto render "$qmd" --to html >/tmp/qpg-render.log 2>&1; then
    red "  ERROR rendering $qmd"; sed 's/^/        /' /tmp/qpg-render.log | tail -20
    return 1
  fi
  return 0
}

run_case() {
  local name="$1"; shift
  [ -n "$FILTER" ] && [[ "$name" != *"$FILTER"* ]] && return 0
  echo "• $name"
  local qmd="tests/cases/$name.qmd" html="tests/cases/$name.html"
  if ! render "$qmd"; then FAIL=$((FAIL+1)); return; fi
  while [ $# -gt 0 ]; do
    check "$html" "$1" "$2" "$3"; shift 3
  done
}

echo "quarto $(quarto --version)   gp $(gp --version 2>&1 | sed -n 's/.*Version \([0-9.]*\).*/\1/p' | head -1)"
echo

run_case state \
  present '42'                  'variable set in cell 1 is visible in cell 2' \
  present 'parigp'              'code is highlighted with the PARI/GP definition'

run_case options \
  absent  'ECHO_HIDDEN_CODE")'  'echo: false hides the source' \
  present 'ECHO_HIDDEN_CODE'    'echo: false still shows the output' \
  absent  'OUTPUT_HIDDEN<'      'output: false hides the output' \
  present 'OUTPUT_HIDDEN"'      'output: false still shows the source' \
  present 'NEVER_RUN'           'eval: false still shows the source' \
  absent  'NOT_INCLUDED'        'include: false drops the cell entirely'

run_case errors \
  present 'cell-output-error'   'gp errors are marked as error output' \
  present 'impossible inverse'  'the gp error text is shown' \
  present '42'                  'the session survives an error'

run_case diagnostics \
  present 'before the error</code>'  'what a cell printed before an error stays text' \
  present 'cell-output-error'        'the error is an error block of its own' \
  present 'cell-output-stderr'       'a warning is a warning block' \
  present '4000000'                  'the warning text is shown' \
  present 'after the warning</code>' 'the cell goes on after a warning' \
  absent  '6000000'                  'warning: false hides the warning' \
  present 'quiet</code>'             'warning: false keeps the output'

run_case config \
  present '3.14159265358979323846' 'precision: 50 is applied' \
  present '12345'                  'prelude is executed'

run_case asis \
  present '<h2'                 'output: asis is interpreted as markdown'

run_case inline \
  present 'is 100000000000000000039'  'inline code is evaluated' \
  present 'has 21 digits'             'inline code sees the state of earlier cells' \
  present '`{gp} p`'                  'inline code inside a fenced block is left alone' \
  present '<code>```{gp}</code>'      'a code span showing a fence is not evaluated' \
  present '<code>`{gp}`</code>'       'a bare `{gp}` span is not evaluated' \
  present 'still works: 1024'         'substitution resumes after a fenced block'

# Highlighting is a component of its own: pari-gp.xml is useful without the
# engine, and gen_xml.py depends on what gp prints, which has silently dropped
# whole categories before. Assert on both the generated list and the render.
run_case highlight \
  present '<span class="co">\\ a line comment'    'a \\ comment is highlighted' \
  present '<span class="co">/* a block comment'  'a /* */ comment is highlighted' \
  present '<span class="pp">\p</span>'            'a metacommand is highlighted' \
  present '<span class="pp">?factor</span>'      'a help query is highlighted' \
  present '<span class="at">.disc</span>'        'member access is highlighted' \
  present '<span class="bn">0xFF</span>'         'a hex literal is highlighted' \
  present '<span class="fl">1.23e-10</span>'     'a float literal is highlighted' \
  present '<span class="cf">for</span>'          'a control-flow keyword is highlighted' \
  present '<span class="fu">nextprime</span>'    'a function name is highlighted' \
  present '<span class="sc">\n</span>'            'a string escape is highlighted'

# The keyword list itself: one name from each corner of the function set, so
# that a category dropped by gen_xml.py is noticed here rather than by a user.
if [ -z "$FILTER" ] || [[ "syntax" == *"$FILTER"* ]]; then
  echo "• syntax"
  xml=_extensions/pari-gp/pari-gp.xml
  for fn in nextprime factor bnfinit ellinit mfinit lfun; do
    check "$xml" present "<item>$fn</item>" "the function list contains $fn"
  done
  n=$(grep -c '<item>' "$xml")
  if [ "$n" -ge 1000 ]; then
    green "  PASS  the function list has $n entries"; PASS=$((PASS+1))
  else
    red   "  FAIL  the function list has only $n entries; a category was dropped"
    FAIL=$((FAIL+1))
  fi
  # The editor catalog and grammar come from the same list (gen_catalog.py).
  if python3 - catalog/pari-gp.json catalog/pari-gp.tmLanguage.json <<'PY'
import json, sys
cat = json.load(open(sys.argv[1], encoding="utf-8"))
names = {f["name"]: f for f in cat["functions"]}
assert len(names) >= 1000, len(names)
assert names["ellinit"]["signature"].startswith("ellinit("), names["ellinit"]
assert all(f["help"] for f in cat["functions"])
grammar = json.load(open(sys.argv[2], encoding="utf-8"))
assert grammar["scopeName"] == "source.gp"
assert "lfun" in grammar["repository"]["keywords"]["patterns"][2]["match"]
PY
  then
    green "  PASS  the editor catalog and the TextMate grammar are complete"; PASS=$((PASS+1))
  else
    red   "  FAIL  catalog/ is incomplete; run make syntax"; FAIL=$((FAIL+1))
  fi
fi

run_case figures \
  present '<svg'                'an exported SVG becomes an inline figure' \
  absent  '&quot;&lt;svg'       'the quotes gp puts around a string are stripped' \
  absent  '<?xml'               'the XML prolog is not inlined into the page' \
  present 'role="img"'          'the figure is exposed as an image' \
  present 'A sine wave'         'fig-alt becomes the accessible name' \
  present 'href="#fig-zeta"'    'a labelled figure can be cross-referenced' \
  present 'Figure&nbsp;1'       'a labelled figure is numbered'

# Non-HTML formats get a file on disk instead of an inline SVG.
if [ -z "$FILTER" ] || [[ "figures" == *"$FILTER"* ]]; then
  echo "• figures (non-HTML)"
  rm -rf tests/cases/figures_files
  if quarto render tests/cases/figures.qmd --to gfm >/tmp/qpg-gfm.log 2>&1; then
    if [ -f tests/cases/figures_files/figure-gp/fig-zeta.svg ]; then
      green "  PASS  the figure is written next to the document"; PASS=$((PASS+1))
    else
      red   "  FAIL  no SVG file was written"; FAIL=$((FAIL+1))
    fi
    check tests/cases/figures.md present '](figures_files/figure-gp/' \
      'the document references the figure file'
  else
    red "  ERROR rendering tests/cases/figures.qmd to gfm"; FAIL=$((FAIL+1))
  fi
fi

# Freezing: a second render must replay the cache instead of re-running gp,
# and the cached pandoc options must not contain an absolute path, because
# _freeze/ is committed and replayed on other machines.
#
# Two things make this test able to fail, and neither may be "simplified" away:
# - tests/freeze/ is a project of its own, rendered whole. Quarto honours
#   `freeze` only in a render of a whole project; `quarto render file.qmd`
#   always executes, so rendering the file would re-run gp every time.
# - the document seeds random() from the clock. gp starts from the same seed
#   in every session, so a re-execution would print the same number anyway.
if [ -z "$FILTER" ] || [[ "freeze" == *"$FILTER"* ]]; then
  echo "• freeze"
  rm -rf tests/freeze/_freeze tests/freeze/freeze.html
  if quarto render tests/freeze >/tmp/qpg-frz.log 2>&1; then
    first=$(grep -oE '[0-9]{15,}' tests/freeze/freeze.html | head -1)
    quarto render tests/freeze >/tmp/qpg-frz2.log 2>&1
    second=$(grep -oE '[0-9]{15,}' tests/freeze/freeze.html | head -1)
    if [ -n "$first" ] && [ "$first" = "$second" ]; then
      green "  PASS  a frozen document is not re-executed"; PASS=$((PASS+1))
    else
      red   "  FAIL  the document was re-executed despite freeze: true"; FAIL=$((FAIL+1))
    fi
    # The JSON is pretty-printed, so parse it rather than grep for a pattern
    # that a line break can hide.
    frz=$(find tests/freeze/_freeze -name '*.json' | head -1)
    if python3 -c '
import json, sys
defs = json.load(open(sys.argv[1]))["result"]["pandoc"]["syntax-definitions"]
sys.exit(not defs or any(d.startswith("/") for d in defs))' "$frz" 2>/dev/null; then
      green "  PASS  the cached syntax-definition path is relative"; PASS=$((PASS+1))
    else
      red   "  FAIL  the cached syntax-definition path is not relative"; FAIL=$((FAIL+1))
    fi
    check tests/freeze/freeze.html present 'parigp' 'a frozen document is still highlighted'
  else
    red "  ERROR rendering the tests/freeze project"; FAIL=$((FAIL+1))
  fi
fi

run_case latex \
  present '\frac{1}{3} x^2 + 1'                    'output: latex shows the last result as maths' \
  present '\begin{pmatrix} 1&amp;2 \\ 3&amp;4 \end{pmatrix}' 'a matrix becomes a pmatrix environment' \
  present 'before the matrix</code>'               'what the cell printed before stays text' \
  present '\begin{pmatrix} 2&amp;3 \\ 3&amp;2 \\ 5&amp;1 \end{pmatrix}' 'tex() in a cell is display maths' \
  present '<code>[5, 6]</code>'                    'a cell without the option is unchanged' \
  present 'math inline">\(\frac{1}{3}\)</span> and a is 5' 'inline tex() is inline maths, nothing else' \
  absent  'quarto-pari-gp'                         'no marker is left in the page' \
  absent  'qpg_'                                   'no helper variable shows'

run_case export \
  present '<code>[1152921504606846976, 7, 1/3' 'an exported result is still shown'
if [ -z "$FILTER" ] || [[ "export" == *"$FILTER"* ]]; then
  if python3 - <<'PY'
import json
data = json.load(open("tests/cases/export-data.json", encoding="utf-8"))
assert data[0] == "1152921504606846976" and data[1] == 7 and data[2] == "1/3"
assert data[3] == [[1, 2], [3, 4]] and data[4] == 'a "quoted" text'
assert open("tests/cases/export-table.csv").read() == '1,2\n3,"a, b"\n'
assert open("tests/cases/export-primes.csv").read() == "2\n3\n5\n7\n11\n"
PY
  then
    green "  PASS  export: writes JSON (big integers as text) and CSV"; PASS=$((PASS+1))
  else
    red   "  FAIL  the exported files are not as expected"; FAIL=$((FAIL+1))
  fi
fi

# The error case must make the render fail.
if [ -z "$FILTER" ] || [[ "fail-on-error" == *"$FILTER"* ]]; then
  echo "• fail-on-error"
  if quarto render tests/expect-fail/fail-on-error.qmd --to html >/tmp/qpg-fail.log 2>&1; then
    red   "  FAIL  an unhandled gp error should stop the render"; FAIL=$((FAIL+1))
  else
    green "  PASS  an unhandled gp error stops the render"; PASS=$((PASS+1))
    if grep -q 'error: true' /tmp/qpg-fail.log; then
      green "  PASS  the message explains how to allow the error"; PASS=$((PASS+1))
    else
      red   "  FAIL  the message should mention 'error: true'"; FAIL=$((FAIL+1))
    fi
  fi
fi

# A cell that runs past the timeout stops the render and says so, rather
# than blaming an unbalanced cell (killing gp ends its output early).
if [ -z "$FILTER" ] || [[ "timeout" == *"$FILTER"* ]]; then
  echo "• timeout"
  if quarto render tests/expect-fail/timeout.qmd --to html >/tmp/qpg-timeout.log 2>&1; then
    red   "  FAIL  a cell past the timeout should stop the render"; FAIL=$((FAIL+1))
  elif grep -q 'did not finish within 2s' /tmp/qpg-timeout.log; then
    green "  PASS  a cell past the timeout is reported as a timeout"; PASS=$((PASS+1))
  else
    red   "  FAIL  the message should say the timeout ran out"; FAIL=$((FAIL+1))
  fi
fi

# An invalid front-matter option stops the render and names the option.
for bad in "bad-config|timeout: -10|positive number of seconds" \
           "bad-stacksize|stacksize: |a size such as" \
           "export-no-result|export: none.json|has no statement" \
           "export-bad-file|export: \"data.txt\"|ending in .json or .csv"; do
  IFS='|' read -r name option expected <<<"$bad"
  [ -n "$FILTER" ] && [[ "$name" != *"$FILTER"* ]] && continue
  echo "• $name"
  if quarto render "tests/expect-fail/$name.qmd" --to html >/tmp/qpg-bad.log 2>&1; then
    red   "  FAIL  $name should stop the render"; FAIL=$((FAIL+1))
  elif grep -qF -- "$option" /tmp/qpg-bad.log && grep -qF -- "$expected" /tmp/qpg-bad.log; then
    green "  PASS  $name is refused, naming the option"; PASS=$((PASS+1))
  else
    red   "  FAIL  $name: the message should name '$option'"; FAIL=$((FAIL+1))
  fi
done

# A script larger than the pipe and a cell with a lot of output: gp
# blocks writing its output while the engine is still writing the script,
# unless the engine reads gp's output while it writes. Generated here so
# the 170 kB document is not in git; the timeout makes a hang a failure.
{
  printf -- '---\ntitle: "Large output"\nengine: pari-gp\nformat: html\n'
  printf -- 'pari-gp:\n  timeout: 30\n---\n\n'
  printf -- '```{gp}\nfor(i = 1, 30000, print(i))\n```\n\n'
  # paste, not "seq -s,": BSD seq (macOS) ends the list with a comma
  printf -- '```{gp}\nv = [%s];\nprint("length ", #v)\n```\n' "$(seq 1 30000 | paste -sd, -)"
} > tests/cases/large-output.qmd
run_case large-output \
  present '29999'           'a cell with 170 kB of output renders' \
  present 'length 30000'    'a 170 kB script is read to the end'

echo
if [ "$FAIL" -eq 0 ]; then green "$PASS passed, 0 failed"; exit 0
else red "$PASS passed, $FAIL failed"; exit 1; fi
