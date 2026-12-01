#!/usr/bin/env python3
# (c) PARI-GP-ENGINE 2026
"""Generate pari-gp.xml, the KDE/Skylighting syntax definition."""

import html
import re
import shlex
import subprocess
import sys

ARG_DEST = 2  # sys.argv index of the output path
MIN_FUNCTIONS = 500  # fewer from "? *" means this gp does not have it

CONTROL = """break next return if while until for foreach forcomposite fordiv
fordivfactored forell forfactored forpart forperm forprime forprimestep
forqfvec forsquarefree forstep forsubgroup forsubset forvec fortraverse
my local global goto""".split()

CONSTANTS = "Pi Euler Catalan I oo".split()

MEMBERS = """a1 a2 a3 a4 a6 area b2 b4 b6 b8 bid bnf c4 c6 clgp cyc diff disc e
eta f fu gen group index j mod nf no normfu omega orders p pol polabs r1
r2 reg
roots sign t2 tate tu zk zkst""".split()

DEFAULTS = """TeXstyle breakloop colors compatible datadir debug debugfiles
debugmem echo factor_add_primes factor_proven format graphcolormap
graphcolors help histfile histsize lines linewrap log logfile nbthreads
new_galois_format output parisize parisizemax path prettyprinter
primelimit prompt prompt_cont psfile readline realbitprecision
realprecision recover secure seriesprecision simplify sopath strictargs
strictmatch threadsize
threadsizemax timer""".split()


def ask(gp, query):
    """Return what gp prints for one help ``query``, errors included."""
    try:
        # stderr into stdout, as "2>&1" did, but without a shell: the
        # same on Windows, and no quoting of the gp path
        return subprocess.run(
            [*shlex.split(gp), "-f"],
            input=f"{query}\n",
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=60,
            check=False,
        ).stdout
    except subprocess.TimeoutExpired:
        return ""


def topics(gp="gp"):
    """Return the numbers of the help topics that list functions.

    Only when ``? *`` does not list the functions (see :func:`harvest`).
    Read from gp's own numbered list rather than assumed: up to 2.17
    ``?`` shows it, and 2.19 moved it to ``? *``. Topic 0 (the user's
    own functions) and the one about the PARI community list no built-in
    functions.
    """
    listing = ask(gp, "?") + "\n" + ask(gp, "? *")
    found = sorted(
        {
            int(m.group(1))
            for m in re.finditer(r"^\s*(\d+):\s*(.*)$", listing, re.M)
            if int(m.group(1)) > 0 and "community" not in m.group(2).lower()
        }
    )
    return found or list(range(1, 18))


def words(text):
    """Return the identifiers in gp's output."""
    return {
        t
        for line in text.splitlines()
        for t in line.split()
        if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", t)
    }


def harvest(gp="gp"):
    """Ask the installed gp for its function list.

    ``? *`` lists every built-in function in one query, and ``?.`` the
    member functions. That does not depend on how gp numbers its help
    topics, which 2.19 changed (its ``?`` no longer shows a numbered
    list at all). A gp without ``? *`` falls back to one gp invocation
    per help topic: when several ?n requests are piped into a single
    session gp silently drops some of them, leaving whole categories
    out. How many functions came, and from where, goes to stderr.
    """
    banner = set(
        """GP PARI CALCULATOR Version released amd64 arm64 running linux
        darwin windows x86 kernel bit compiled gcc clang Ubuntu Debian
        threading engine pthread nbthreads readline disabled enabled
        extended help Copyright The Group is free software covered by
        the GNU General Public License and comes WITHOUT ANY WARRANTY
        WHATSOEVER Type for how to get moral possibly technical support
        quit Goodbye parisize primelimit factorlimit RETURN Jan Feb Mar
        Apr May Jun Jul Aug Sep Oct Nov Dec GMP
        MPIR version single multi""".split()
    )
    star = ask(gp, "? *")
    toks = words(star) - banner
    source = "? *"
    if len(toks) < MIN_FUNCTIONS:
        # what this gp's "? *" says instead goes to the log
        print(star.strip(), file=sys.stderr)
        numbers = topics(gp)
        toks, source = set(), f"help topics {numbers}"
        for n in numbers:
            toks |= words(ask(gp, f"?{n}"))
    toks |= words(ask(gp, "?."))
    toks -= banner
    print(f"{len(toks)} words from {source} and ?.", file=sys.stderr)
    return sorted(t for t in toks if len(t) > 1 or t == "I")


def version(gp="gp"):
    """Return the version of the installed gp, such as ``2.17.3``."""
    ver = subprocess.run(
        [*shlex.split(gp), "--version"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        check=False,
    ).stdout
    m = re.search(r"Version\s+([0-9.]+)", ver)
    return m.group(1) if m else "unknown"


def lst(name, items):
    """Return the XML ``<list>`` element of one group of keywords.

    Each item is HTML-escaped and indented to sit inside the generated
    ``<highlighting>`` block.
    """
    body = "\n".join(f"      <item>{html.escape(i)}</item>" for i in items)
    return f'    <list name="{name}">\n{body}\n    </list>'


def main():
    """Write the PARI/GP syntax definition XML file and report its size.

    The gp executable is taken from ``sys.argv[1]`` (default ``gp``) and
    the output path from ``sys.argv[2]`` (default ``pari-gp.xml``). The
    function list comes from :func:`harvest`, minus the words already
    listed in the control-flow, constant and default groups.
    """
    gp = sys.argv[1] if len(sys.argv) > 1 else "gp"
    fns = harvest(gp)
    known = set(CONTROL) | set(CONSTANTS) | set(DEFAULTS)
    fns = [f for f in fns if f not in known]
    pariver = version(gp)

    # check-widths: off (the XML template: wrapping it would change the
    # file it writes)
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE language SYSTEM "language.dtd">
<!--
  PARI/GP syntax definition for Skylighting / Pandoc / Quarto / KDE Kate.

  Generated by tools/gen_xml.py from the function list of the installed
  PARI/GP interpreter (version {pariver}). Regenerate with `make syntax`.

  PARI/GP is developed by the PARI Group, Universite de Bordeaux:
  https://pari.math.u-bordeaux.fr/
-->
<language name="pari-gp"
          alternativeNames="gp;PARI/GP;pari"
          section="Scientific"
          version="1"
          kateversion="5.0"
          extensions="*.gp;*.gpi"
          mimetype="text/x-pari-gp"
          author="Enrique Pérez Herrero"
          license="MIT"
          priority="5"
          indenter="cstyle">
  <highlighting>
{lst("controlflow", CONTROL)}
{lst("constants", CONSTANTS)}
{lst("functions", fns)}
{lst("defaults", DEFAULTS)}
{lst("members", MEMBERS)}
    <contexts>
      <context name="Normal" attribute="Normal Text" lineEndContext="#stay">
        <!-- comments: \\\\ to end of line, and C-style block comments -->
        <Detect2Chars char="\\" char1="\\" attribute="Comment" context="LineComment"/>
        <Detect2Chars char="/" char1="*" attribute="Comment" context="BlockComment" beginRegion="Comment"/>
        <!-- gp metacommands, only meaningful at the start of a line -->
        <RegExpr String="^\\s*\\\\[a-zA-Z]+" attribute="Metacommand" context="#stay" column="0"/>
        <RegExpr String="^\\s*\\\\[0-9]*\\s*$" attribute="Metacommand" context="#stay" column="0"/>
        <RegExpr String="^\\s*\\?+[a-zA-Z0-9_.*]*" attribute="Metacommand" context="#stay" column="0"/>
        <!-- strings -->
        <DetectChar char="&quot;" attribute="String" context="String"/>
        <!-- member access: E.disc, bnf.clgp ... -->
        <RegExpr String="\\.[a-zA-Z_][a-zA-Z0-9_]*" attribute="Member" context="#stay"/>
        <!-- numbers: 1.5e10, 0x1f, 3.14, 42 -->
        <RegExpr String="\\b0[xX][0-9a-fA-F]+\\b" attribute="Hex"/>
        <RegExpr String="\\b[0-9]+\\.[0-9]*([eE][-+]?[0-9]+)?" attribute="Float"/>
        <RegExpr String="\\.[0-9]+([eE][-+]?[0-9]+)?" attribute="Float"/>
        <RegExpr String="\\b[0-9]+[eE][-+]?[0-9]+" attribute="Float"/>
        <RegExpr String="\\b[0-9]+\\b" attribute="Number"/>
        <!-- keywords -->
        <keyword String="controlflow" attribute="Control Flow"/>
        <keyword String="constants" attribute="Constant"/>
        <keyword String="defaults" attribute="Default"/>
        <keyword String="functions" attribute="Function"/>
        <!-- user function definition: name(args) = -->
        <RegExpr String="\\b[a-zA-Z_][a-zA-Z0-9_]*(?=\\s*\\()" attribute="Normal Text"/>
        <!-- operators -->
        <RegExpr String="(\\+\\+|--|&lt;&lt;=?|&gt;&gt;=?|&lt;=|&gt;=|==|!=|&amp;&amp;|\\|\\||-&gt;|\\+=|-=|\\*=|/=|%=|\\\\=|\\^=)" attribute="Operator"/>
        <AnyChar String="+-*/%^!&lt;&gt;=&amp;|~?:" attribute="Operator"/>
        <AnyChar String="()[]{{}}" attribute="Symbol"/>
        <AnyChar String=",;" attribute="Symbol"/>
      </context>

      <context name="LineComment" attribute="Comment" lineEndContext="#pop"/>

      <context name="BlockComment" attribute="Comment" lineEndContext="#stay">
        <Detect2Chars char="*" char1="/" attribute="Comment" context="#pop" endRegion="Comment"/>
      </context>

      <context name="String" attribute="String" lineEndContext="#pop">
        <RegExpr String="\\\\[\\\\&quot;nt]" attribute="String Char"/>
        <DetectChar char="&quot;" attribute="String" context="#pop"/>
      </context>
    </contexts>

    <itemDatas>
      <itemData name="Normal Text"  defStyleNum="dsNormal"/>
      <itemData name="Control Flow" defStyleNum="dsControlFlow" bold="1"/>
      <itemData name="Function"     defStyleNum="dsFunction"/>
      <itemData name="Constant"     defStyleNum="dsConstant"/>
      <itemData name="Default"      defStyleNum="dsVariable"/>
      <itemData name="Member"       defStyleNum="dsAttribute"/>
      <itemData name="Metacommand"  defStyleNum="dsPreprocessor"/>
      <itemData name="Number"       defStyleNum="dsDecVal"/>
      <itemData name="Hex"          defStyleNum="dsBaseN"/>
      <itemData name="Float"        defStyleNum="dsFloat"/>
      <itemData name="String"       defStyleNum="dsString"/>
      <itemData name="String Char"  defStyleNum="dsSpecialChar"/>
      <itemData name="Comment"      defStyleNum="dsComment"/>
      <itemData name="Operator"     defStyleNum="dsOperator"/>
      <itemData name="Symbol"       defStyleNum="dsNormal"/>
    </itemDatas>
  </highlighting>

  <general>
    <comments>
      <comment name="singleLine" start="\\\\"/>
      <comment name="multiLine" start="/*" end="*/" region="Comment"/>
    </comments>
    <keywords casesensitive="1" additionalDeliminator="."/>
  </general>
</language>
"""
    # check-widths: on
    dest = sys.argv[2] if len(sys.argv) > ARG_DEST else "pari-gp.xml"
    with open(dest, "w") as fh:
        fh.write(xml)
    print(f"wrote {dest}  ({len(fns)} functions, PARI/GP {pariver})")


if __name__ == "__main__":
    main()
