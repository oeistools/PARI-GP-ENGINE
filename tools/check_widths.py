# (c) PARI-GP-ENGINE 2026
"""Check line widths: 79 characters per line, 72 in comments.

Every text file tracked by git is checked, as PEP 8 does for Python:
lines of at most 79 characters, and comments of at most 72. A few lines
cannot be split and are left out: Markdown tables, links and long URLs,
the content of fenced code blocks (copied as they are), and generated
files (``--skip``), and blocks between a comment ``check-widths: off``
and one ``check-widths: on`` (a template whose lines are its output).
Exits 1 and lists the lines if any is too long.

Usage: python3 tools/check_widths.py [--skip REGEX]...
"""

import re
import subprocess
import sys
from pathlib import Path

CODE_WIDTH = 79
COMMENT_WIDTH = 72
TEXT = re.compile(
    r"\.(md|qmd|py|ts|js|ps1|cmd|sh|yml|yaml|toml|lua|scss|css|cff)$"
    r"|(^|/)(Makefile|\.gitignore|\.gitattributes|\.prettierignore)$"
)
COMMENT = {
    ".py": r"\s*#",
    ".sh": r"\s*#",
    ".yml": r"\s*#",
    ".yaml": r"\s*#",
    ".toml": r"\s*#",
    ".ps1": r"\s*#",
    ".cff": r"\s*#",
    "Makefile": r"\s*#",
    ".ts": r"\s*(//|/?\*)",
    ".js": r"\s*(//|/?\*)",
    ".scss": r"\s*//",
    ".lua": r"\s*--",
    ".cmd": r"\s*rem\b",
}
FENCE = re.compile(r"\s*(`{3,}|~{3,})")
UNSPLITTABLE = re.compile(r"https?://\S{20,}|\]\(")


def kind(name):
    """Return the key of a file in COMMENT: its suffix, or Makefile."""
    return "Makefile" if name.endswith("Makefile") else Path(name).suffix


def markdown_problems(lines):
    """Yield (line number, width) of overlong prose lines."""
    fence = None
    for n, line in enumerate(lines, 1):
        m = FENCE.match(line)
        if m:
            marker = m.group(1)
            if fence is None:
                fence = marker
            elif marker.startswith(fence):
                fence = None
            continue
        if fence or line.lstrip().startswith("|"):
            continue
        if len(line) > CODE_WIDTH and not UNSPLITTABLE.search(line):
            yield n, len(line), CODE_WIDTH


def code_problems(lines, comment):
    """Yield (line number, width, limit) of overlong code, comments."""
    off = False
    for n, line in enumerate(lines, 1):
        if "check-widths: off" in line:
            off = True
        elif "check-widths: on" in line:
            off = False
            continue
        if off:
            continue
        is_comment = comment and re.match(comment, line)
        limit = COMMENT_WIDTH if is_comment else CODE_WIDTH
        if len(line) > limit and not UNSPLITTABLE.search(line):
            yield n, len(line), limit


def main(argv):
    """Print every overlong line; return the exit code."""
    skips = [
        re.compile(argv[i + 1])
        for i, arg in enumerate(argv)
        if arg == "--skip"
    ]
    names = subprocess.run(
        ["git", "ls-files"], capture_output=True, text=True, check=True
    ).stdout.split()
    bad = 0
    for name in names:
        if not TEXT.search(name) or any(s.search(name) for s in skips):
            continue
        try:
            lines = Path(name).read_text(encoding="utf-8").splitlines()
        except (OSError, UnicodeDecodeError):
            continue
        if kind(name) in (".md", ".qmd"):
            problems = markdown_problems(lines)
        else:
            problems = code_problems(lines, COMMENT.get(kind(name)))
        for n, width, limit in problems:
            print(f"{name}:{n}: {width} characters (at most {limit})")
            bad += 1
    if bad:
        print(f"{bad} lines too long")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
