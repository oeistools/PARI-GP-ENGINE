// (c) PARI-GP-ENGINE 2026
/*
 * pari-gp.ts — a Quarto execution engine for PARI/GP.
 *
 * Executes ```{gp} cells by piping them through a single `gp` session,
 * so variables and defaults set in one cell are visible in the next.
 *
 * Execution model --------------- Every cell of the document is
 * concatenated into one gp script, with a sentinel `print()` after each
 * cell. The whole script is fed to one gp process whose stderr is
 * merged into stdout by the shell, and the combined output is split
 * back apart on the sentinels. Merging the streams in the shell (rather
 * than reading two pipes) is what keeps error text in the exact
 * position gp emitted it, which matters because a gp error is reported
 * *between* two results of the same cell.
 */

import type {
  DependenciesOptions,
  EngineProjectContext,
  ExecuteOptions,
  ExecuteResult,
  ExecutionEngineDiscovery,
  ExecutionEngineInstance,
  ExecutionTarget,
  MappedString,
  Metadata,
  PostProcessOptions,
  QuartoAPI,
} from "@quarto/types";

let quarto: QuartoAPI;

const kEngineName = "pari-gp";
const kCellLanguage = "gp";
/**
 * Class put on emitted code blocks; it matches
 * <language name=...> in pari-gp.xml.
 */
const kHighlightLanguage = "pari-gp";
const kSyntaxDefinition = "pari-gp.xml";
/** How long gp's output may stay open after the timeout kills it. */
const kKillGraceMs = 5000;

// ---------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------

interface GpConfig {
  path: string;
  args: string[];
  stacksize?: string;
  precision?: number;
  bitprecision?: number;
  seriesprecision?: number;
  primelimit?: string;
  timeout: number;
  prelude?: string;
  highlight: boolean;
  // cell-option defaults
  echo: boolean;
  output: boolean;
  error: boolean;
  warning: boolean;
  eval: boolean;
  include: boolean;
}

const kDefaultConfig: GpConfig = {
  path: "gp",
  args: [],
  timeout: 300,
  highlight: true,
  echo: true,
  output: true,
  error: false,
  warning: true,
  eval: true,
  include: true,
};

function asBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    if (/^(true|yes|on)$/i.test(v)) return true;
    if (/^(false|no|off)$/i.test(v)) return false;
  }
  return fallback;
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) {
    return Number(v);
  }
  return undefined;
}

/**
 * A front-matter value that is present but wrong stops the render,
 * naming the option: silently ignoring `timeout: -10` or `precision:
 * fifty` would render with the defaults and hide the mistake.
 */
function badOption(name: string, value: unknown, expected: string): Error {
  return new Error(
    `pari-gp: "${name}: ${
      JSON.stringify(value)
    }" in the document front matter ` +
      `is not valid; it must be ${expected}.`,
  );
}

function positiveNumber(name: string, v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  const n = asNumber(v);
  if (n === undefined || !Number.isFinite(n) || n <= 0) {
    throw badOption(name, v, "a positive number of seconds");
  }
  return n;
}

function positiveInteger(name: string, v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  const n = asNumber(v);
  if (n === undefined || !Number.isInteger(n) || n <= 0) {
    throw badOption(name, v, "a positive whole number");
  }
  return n;
}

/**
 * A size as gp's `default()` reads it: digits, optionally followed by
 * k, M or G. The value goes into a gp string, so anything else (a quote
 * above all) is refused rather than passed on.
 */
function pariSize(name: string, v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const text = String(v).trim();
  if (!/^\d+[kKmMgG]?$/.test(text) || /^0+[kKmMgG]?$/.test(text)) {
    throw badOption(name, v, 'a size such as 8000000, "64M" or "1G"');
  }
  return text;
}

function asStringArray(v: unknown): string[] | undefined {
  if (Array.isArray(v)) return v.map((x) => String(x));
  if (typeof v === "string") return v.split(/\s+/).filter((s) => s.length > 0);
  return undefined;
}

function readConfig(metadata: Metadata | undefined): GpConfig {
  const cfg: GpConfig = { ...kDefaultConfig };
  const raw = metadata?.[kEngineName] ?? metadata?.["pari_gp"] ??
    metadata?.["gp"];
  if (!raw || typeof raw !== "object") return cfg;
  const m = raw as Record<string, unknown>;

  if (typeof m.path === "string") cfg.path = m.path;
  const args = asStringArray(m.args);
  if (args) cfg.args = args;
  cfg.stacksize = pariSize("stacksize", m.stacksize) ?? cfg.stacksize;
  cfg.primelimit = pariSize("primelimit", m.primelimit) ?? cfg.primelimit;
  // Both precisions may be given: bitprecision is applied after
  // precision, so it is the one that holds (as when both are set in
  // gp).
  cfg.precision = positiveInteger("precision", m.precision) ?? cfg.precision;
  cfg.bitprecision = positiveInteger("bitprecision", m.bitprecision) ??
    cfg.bitprecision;
  cfg.seriesprecision =
    positiveInteger("seriesprecision", m.seriesprecision) ??
      cfg.seriesprecision;
  cfg.timeout = positiveNumber("timeout", m.timeout) ?? cfg.timeout;
  if (typeof m.prelude === "string") cfg.prelude = m.prelude;
  cfg.highlight = asBool(m.highlight, cfg.highlight);
  cfg.echo = asBool(m.echo, cfg.echo);
  cfg.output = asBool(m.output, cfg.output);
  cfg.error = asBool(m.error, cfg.error);
  cfg.warning = asBool(m.warning, cfg.warning);
  cfg.eval = asBool(m.eval, cfg.eval);
  cfg.include = asBool(m.include, cfg.include);
  return cfg;
}

/** Per-cell options, resolved against the document-level defaults. */
interface CellOptions {
  eval: boolean;
  echo: boolean;
  output: boolean | "asis" | "latex";
  error: boolean;
  warning: boolean;
  include: boolean;
  classes: string[];
  filename?: string;
  export?: string;
  label?: string;
  figCap?: string;
  figAlt?: string;
  figWidth?: string;
}

/** The `export:` file of a cell: a .json or .csv path, or undefined. */
function exportFile(v: unknown): string | undefined {
  if (v === undefined || v === null || v === false) return undefined;
  if (typeof v !== "string" || !/\.(json|csv)$/i.test(v)) {
    throw badOption("export", v, "a file name ending in .json or .csv");
  }
  return v;
}

function readCellOptions(
  raw: Record<string, unknown> | undefined,
  cfg: GpConfig,
): CellOptions {
  const o = raw ?? {};
  let output: boolean | "asis" | "latex" = cfg.output;
  if (o.output === "asis" || o.results === "asis") output = "asis";
  else if (o.output === "latex") output = "latex";
  else if (o.output !== undefined) output = asBool(o.output, cfg.output);

  return {
    eval: asBool(o.eval, cfg.eval),
    echo: asBool(o.echo, cfg.echo),
    output,
    error: asBool(o.error, cfg.error),
    warning: asBool(o.warning, cfg.warning),
    include: asBool(o.include, cfg.include),
    classes: asStringArray(o.classes)?.map((c) => c.replace(/^\./, "")) ?? [],
    filename: typeof o.filename === "string" ? o.filename : undefined,
    export: exportFile(o.export),
    label: typeof o.label === "string" ? o.label : undefined,
    figCap: typeof o["fig-cap"] === "string" ? o["fig-cap"] : undefined,
    figAlt: typeof o["fig-alt"] === "string" ? o["fig-alt"] : undefined,
    figWidth: o["fig-width"] !== undefined
      ? String(o["fig-width"])
      : undefined,
  };
}

// ---------------------------------------------------------------------
// Running gp
// ---------------------------------------------------------------------

const kMissingGp = (path: string) =>
  `PARI/GP executable "${path}" was not found.\n\n` +
  `Install PARI/GP (https://pari.math.u-bordeaux.fr/download.html), or point ` +
  `the engine at it explicitly:\n\n` +
  `    ---\n    engine: pari-gp\n    pari-gp:\n` +
  `      path: /path/to/gp\n    ---\n`;

function shellQuote(s: string): string {
  if (Deno.build.os === "windows") return `"${s}"`;
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

/** Build the gp script: prelude, then each cell and its sentinel. */
function buildScript(codes: string[], nonce: string, cfg: GpConfig): string {
  const lines: string[] = [];
  // Keep gp's output plain and predictable, whatever the user's gprc
  // says.
  lines.push(`default(colors, "no");`);
  lines.push(`default(timer, 0);`);
  lines.push(`default(breakloop, 0);`);
  lines.push(`default(readline, 0);`);
  lines.push(`default(echo, 0);`);
  lines.push(`default(linewrap, 0);`);
  if (cfg.stacksize) lines.push(`default(parisize, "${cfg.stacksize}");`);
  if (cfg.primelimit) lines.push(`default(primelimit, "${cfg.primelimit}");`);
  if (cfg.precision !== undefined) {
    lines.push(`default(realprecision, ${cfg.precision});`);
  }
  if (cfg.bitprecision !== undefined) {
    lines.push(`default(realbitprecision, ${cfg.bitprecision});`);
  }
  if (cfg.seriesprecision !== undefined) {
    lines.push(`default(seriesprecision, ${cfg.seriesprecision});`);
  }
  // tex(x) prints x as TeX between markers the engine turns into maths.
  lines.push(
    `tex(x) = print("${texMark(nonce)}", strtex(x), "${
      texEnd(nonce)
    }"); return();`,
  );
  lines.push(...exportHelpers(nonce));
  if (cfg.prelude) lines.push(cfg.prelude);
  // Everything gp says while setting up (notably the "new stack size"
  // warning) belongs to no cell; this sentinel lets us drop it.
  lines.push(`print("${sentinel(nonce, -1)}")`);

  codes.forEach((code, i) => {
    lines.push(code.endsWith("\n") ? code.slice(0, -1) : code);
    // The sentinel must start on a fresh line: a cell ending in a
    // comment or an unclosed construct would otherwise swallow it.
    lines.push(`print("${sentinel(nonce, i)}")`);
  });
  lines.push("quit");
  return lines.join("\n") + "\n";
}

function texMark(nonce: string): string {
  return `<<<quarto-pari-gp-tex:${nonce}>>>`;
}

function texEnd(nonce: string): string {
  return `<<<quarto-pari-gp-tex-end:${nonce}>>>`;
}

function lastMark(nonce: string, part: "tex" | "raw" | "end"): string {
  return `<<<quarto-pari-gp-last-${part}:${nonce}>>>`;
}

/**
 * The code run for an `output: latex` cell: the cell with results
 * printed raw (one line each, as `print(%)` writes them), then its last
 * result as TeX and as raw text, so the engine can tell whether the
 * cell ended on a result (the raw text is the output's last line) and
 * replace that line. `%` is stale or undefined when the cell ends with
 * `;`; then nothing matches, or iferr swallows the error, and the
 * output stays as it is.
 */
function latexCell(code: string, nonce: string): string {
  const saved = `qpg_output_${nonce}`;
  return [
    `${saved} = default(output); default(output, 0);`,
    code.endsWith("\n") ? code.slice(0, -1) : code,
    `iferr(print("${lastMark(nonce, "tex")}", strtex(%), ` +
    `"${lastMark(nonce, "raw")}", %, "${lastMark(nonce, "end")}"), ` +
    `qpg_error_${nonce}, );`,
    `default(output, ${saved});`,
  ].join("\n");
}

/**
 * TeX from gp's strtex(), made acceptable to MathJax and to LaTeX with
 * amsmath: one line, no `\*` (PARI's discretionary product), and
 * matrices as a pmatrix environment rather than plain TeX's
 * \pmatrix{...\cr}, which amsmath refuses.
 */
function cleanTex(tex: string): string {
  let s = tex.replace(/\s*\n\s*/g, " ").replaceAll("\\*", " ").trim();
  for (;;) {
    const at = s.indexOf("\\pmatrix{");
    if (at === -1) break;
    const open = at + "\\pmatrix".length;
    let depth = 0;
    let end = -1;
    for (let k = open; k < s.length; k++) {
      if (s[k] === "{") depth++;
      else if (s[k] === "}" && --depth === 0) {
        end = k;
        break;
      }
    }
    if (end === -1) break;
    const rows = s.slice(open + 1, end).trim().replace(/\\cr\s*$/, "")
      .replaceAll("\\cr", " \\\\");
    s = `${s.slice(0, at)}\\begin{pmatrix} ${rows.trim()} \\end{pmatrix}` +
      s.slice(end + 1);
  }
  return s.replace(/ {2,}/g, " ");
}

/** Text and maths of one cell's output: tex() calls become formulas. */
interface Piece {
  text?: string;
  math?: string;
}

function splitTex(output: string, nonce: string): Piece[] {
  const pieces: Piece[] = [];
  const mark = texMark(nonce);
  const end = texEnd(nonce);
  let rest = output;
  for (;;) {
    const at = rest.indexOf(mark);
    const stop = at === -1 ? -1 : rest.indexOf(end, at);
    if (stop === -1) break;
    pieces.push({ text: rest.slice(0, at) });
    pieces.push({ math: cleanTex(rest.slice(at + mark.length, stop)) });
    rest = rest.slice(stop + end.length).replace(/^\r?\n/, "");
  }
  pieces.push({ text: rest });
  return pieces.filter((p) =>
    p.math !== undefined || trimOutput(p.text!) !== ""
  );
}

/**
 * For an `output: latex` cell, take out the block latexCell() appended
 * and, if the output ends with the last result's raw text, put the TeX
 * in its place.
 */
function applyLastLatex(output: string, nonce: string): string {
  const tex = lastMark(nonce, "tex");
  const at = output.lastIndexOf(tex);
  if (at === -1) return output;
  const raw = output.indexOf(lastMark(nonce, "raw"), at);
  const end = output.indexOf(lastMark(nonce, "end"), raw);
  if (raw === -1 || end === -1) return output;
  const texText = output.slice(at + tex.length, raw);
  const rawText = output.slice(raw + lastMark(nonce, "raw").length, end)
    .trim();
  const before = output.slice(0, at).replace(/\s+$/, "");
  const lines = before.split(/\r?\n/);
  if (rawText === "" || lines[lines.length - 1].trim() !== rawText) {
    return before;
  }
  lines.pop();
  return lines.join("\n") + `\n${texMark(nonce)}${texText}${texEnd(nonce)}`;
}

function exportMark(nonce: string, part: "start" | "end" | "none"): string {
  return `<<<quarto-pari-gp-export-${part}:${nonce}>>>`;
}

/**
 * gp functions that write a value as JSON or CSV, named with the run's
 * nonce so they cannot clash with the document's own. In JSON, an
 * integer that a JavaScript number holds exactly (below 2^53) is a
 * number; anything else (a larger integer, a real, a fraction, a
 * polynomial) is a string in gp's own notation, so no precision is
 * lost. Vectors and columns are arrays, a matrix an array of its rows.
 */
function exportHelpers(n: string): string[] {
  // String.raw keeps gp's backslashes as written: "\"" is a quote, "\\"
  // a backslash and "\n" a newline, inside gp strings.
  return [
    String.raw`qpg_jstr_${n}(s) = Str("\"", strjoin(strsplit(strjoin(` +
    String.raw`strsplit(s, "\\"), "\\\\"), "\""), "\\\""), "\"");`,
    String.raw`qpg_json_${n}(x) = my(t = type(x)); if(t == "t_INT", ` +
    String.raw`if(abs(x) < 2^53, Str(x), qpg_jstr_${n}(Str(x))), ` +
    String.raw`t == "t_VEC" || t == "t_COL" || t == "t_LIST", ` +
    String.raw`Str("[", strjoin(apply(qpg_json_${n}, Vec(x)), ","), "]"), ` +
    String.raw`t == "t_MAT", Str("[", strjoin(vector(matsize(x)[1], i, ` +
    String.raw`qpg_json_${n}(x[i, ])), ","), "]"), ` +
    String.raw`t == "t_STR", qpg_jstr_${n}(x), qpg_jstr_${n}(Str(x)));`,
    String
      .raw`qpg_field_${n}(v) = my(s = if(type(v) == "t_STR", v, Str(v))); ` +
    String.raw`if(#strsplit(s, ",") > 1 || #strsplit(s, "\"") > 1, ` +
    String.raw`Str("\"", strjoin(strsplit(s, "\""), "\"\""), "\""), s);`,
    String.raw`qpg_row_${n}(v) = strjoin(apply(qpg_field_${n}, Vec(v)), ",");`,
    String.raw`qpg_csv_${n}(x) = my(t = type(x)); if(t == "t_MAT", ` +
    String
      .raw`strjoin(vector(matsize(x)[1], i, qpg_row_${n}(x[i, ])), "\n"), ` +
    String
      .raw`t == "t_VEC" || t == "t_COL" || t == "t_LIST", my(v = Vec(x)); ` +
    String
      .raw`if(#v && type(v[1]) == "t_VEC", strjoin(apply(qpg_row_${n}, v), ` +
    String
      .raw`"\n"), strjoin(apply(qpg_field_${n}, v), "\n")), ` +
    String.raw`qpg_field_${n}(x));`,
  ];
}

/**
 * An `export:` cell: a marker string as a result before the code, then
 * the value of the cell's last statement (gp's `%`, set even by `a =
 * 5;`) as JSON or CSV. If `%` is still the marker, the cell had no
 * statement at all (gp keeps `%` from earlier cells, so without the
 * marker an earlier value would be exported). The marker's own output
 * line is removed by takeExport().
 */
function exportCell(code: string, file: string, nonce: string): string {
  const fn = file.toLowerCase().endsWith(".csv") ? "qpg_csv" : "qpg_json";
  const none = exportMark(nonce, "none");
  return [
    `"${none}"`,
    code.endsWith("\n") ? code.slice(0, -1) : code,
    `if(type(%) == "t_STR" && % == "${none}", print("${none}"), ` +
    `print("${exportMark(nonce, "start")}", ${fn}_${nonce}(%), ` +
    `"${exportMark(nonce, "end")}"));`,
  ].join("\n");
}

/**
 * Take the export block out of a cell's output; return the output
 * without it and the exported text (null if the cell had no result).
 */
function takeExport(
  output: string,
  nonce: string,
): { output: string; data: string | null } {
  const none = exportMark(nonce, "none");
  // the marker value gp printed (quoted) before the code
  output = output.replace(`"${none}"\n`, "").replace(`"${none}"`, "");
  // printed again (unquoted) after the code: the cell had no statement
  if (output.includes(none)) {
    return {
      output: output.replace(`${none}\n`, "").replace(none, ""),
      data: null,
    };
  }
  const start = exportMark(nonce, "start");
  const end = exportMark(nonce, "end");
  const at = output.lastIndexOf(start);
  const stop = at === -1 ? -1 : output.indexOf(end, at);
  if (stop === -1) return { output, data: null };
  return {
    output: output.slice(0, at) +
      output.slice(stop + end.length).replace(/^\r?\n/, ""),
    data: output.slice(at + start.length, stop),
  };
}

/** Write an exported result next to the document; JSON is validated. */
function writeExport(
  file: string,
  data: string | null,
  cwd: string,
  line?: number,
): void {
  const where = line ? ` (cell at line ${line})` : "";
  if (data === null) {
    throw new Error(
      `pari-gp: "export: ${file}"${where} needs a value to export, but the ` +
        `cell has no statement (only comments or nothing). The value ` +
        `exported is that of the cell's last statement, as gp's % gives it.`,
    );
  }
  let text = data.trim();
  if (/\.json$/i.test(file)) {
    text = JSON.stringify(JSON.parse(text), null, 2);
  }
  const path = file.startsWith("/") ? file : `${cwd}/${file}`;
  Deno.writeTextFileSync(path, text + "\n");
}

function sentinel(nonce: string, i: number): string {
  return `<<<quarto-pari-gp:${nonce}:${i}>>>`;
}

interface GpRun {
  /** Output of each executed cell, in order. */
  outputs: string[];
  /** True when gp stopped before reaching the end of the script. */
  truncated: boolean;
}

async function runGp(
  codes: string[],
  cfg: GpConfig,
  cwd: string,
  nonce: string,
): Promise<GpRun> {
  if (codes.length === 0) return { outputs: [], truncated: false };

  const script = buildScript(codes, nonce, cfg);

  // `-q` quiet (no banner/prompt), `-f` skip the user's gprc so a
  // document renders the same on every machine. Both go first so
  // document-supplied args can still override them.
  const gpArgs = ["-q", "-f", ...cfg.args].map(shellQuote).join(" ");
  // The shell is here for "2>&1" alone: gp writes errors to stderr and
  // results to stdout, and only one pipe for both keeps each error next
  // to the cell that raised it. Deno.Command cannot give two streams
  // one pipe, and reading them separately loses their order. Every word
  // is quoted.
  const cmdline = `${shellQuote(cfg.path)} ${gpArgs} 2>&1`;
  // On Windows the command line goes to cmd as it is: Deno would escape
  // its inner quotes as \" for C programs, which cmd does not
  // understand (it looked for a program called \"gp\"). With /s, cmd
  // drops the outer pair.
  const windows = Deno.build.os === "windows";
  const [exe, args] = windows
    ? ["cmd", ["/d", "/s", "/c", `"${cmdline}"`]]
    : ["/bin/sh", ["-c", `exec ${cmdline}`]];

  const controller = new AbortController();
  let child: Deno.ChildProcess | undefined;
  const timer = setTimeout(() => {
    // On Windows killing cmd leaves gp, its child, running with the
    // output pipe open, so the render would wait for it forever: kill
    // the tree.
    if (windows && child) {
      new Deno.Command("taskkill", {
        args: ["/T", "/F", "/PID", String(child.pid)],
        stdout: "null",
        stderr: "null",
      }).spawn();
    }
    controller.abort();
  }, cfg.timeout * 1000);

  let stdout: string;
  try {
    child = new Deno.Command(exe as string, {
      args: args as string[],
      windowsRawArguments: windows,
      cwd,
      stdin: "piped",
      stdout: "piped",
      stderr: "null",
      signal: controller.signal,
    }).spawn();

    // Write the script while reading gp's output, not before: with a
    // script larger than the pipe, gp fills its output pipe and stops
    // reading its input while we wait to finish writing it, and both
    // sides hang until the timeout.
    const writing = (async () => {
      const writer = child.stdin.getWriter();
      try {
        await writer.write(new TextEncoder().encode(script));
      } finally {
        await writer.close().catch(() => {/* gp may have quit already */});
      }
    })();

    // After the timeout, wait a few seconds for gp's output to close
    // and no more: on Windows a killed process tree can leave the pipe
    // open, and the render must end anyway (with the timeout message,
    // below).
    const gaveUp = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => {
        setTimeout(() => reject(new Error("aborted")), kKillGraceMs);
      });
    });
    gaveUp.catch(() => {/* only the race below needs it */});
    const result = await Promise.race([child.output(), gaveUp]);
    await writing.catch(() => {/* gp quit before reading it all */});
    stdout = new TextDecoder().decode(result.stdout);
    // Killing gp on timeout ends its output early instead of raising.
    if (controller.signal.aborted) throw new Error("aborted");
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) {
      throw new Error(kMissingGp(cfg.path));
    }
    if (controller.signal.aborted) {
      throw new Error(
        `PARI/GP did not finish within ${cfg.timeout}s. ` +
          `Raise the limit with ` +
          `"pari-gp: { timeout: <seconds> }" in the document front matter.`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  // A shell reports a missing executable on stdout once we merge the
  // streams.
  if (
    /(command not found|not recognized as an internal)/i.test(stdout) &&
    !stdout.includes(sentinel(nonce, 0))
  ) {
    throw new Error(kMissingGp(cfg.path));
  }

  const outputs: string[] = [];
  let rest = stdout;
  let truncated = false;
  const preludeMark = sentinel(nonce, -1);
  const preludeAt = rest.indexOf(preludeMark);
  if (preludeAt !== -1) {
    rest = rest.slice(preludeAt + preludeMark.length).replace(/^\r?\n/, "");
  }
  for (let i = 0; i < codes.length; i++) {
    const mark = sentinel(nonce, i);
    const at = rest.indexOf(mark);
    if (at === -1) {
      outputs.push(rest);
      for (let j = i + 1; j < codes.length; j++) outputs.push("");
      truncated = true;
      break;
    }
    outputs.push(rest.slice(0, at));
    rest = rest.slice(at + mark.length).replace(/^\r?\n/, "");
  }
  return { outputs, truncated };
}

// ---------------------------------------------------------------------
// Markdown emission
// ---------------------------------------------------------------------

/**
 * gp prefixes both errors and warnings with "***", so the two have to
 * be told apart by what follows: only "*** Warning: ..." is a warning,
 * and a document should not fail to render because the stack had to
 * grow.
 */
const kDiagnosticLine = /^\s*\*\*\*/;

function isGpError(text: string): boolean {
  return text.split(/\r?\n/).some((line) =>
    kDiagnosticLine.test(line) && !/\*\*\*\s+Warning:/.test(line)
  );
}

/** One run of a cell's output: printed text, a warning or an error. */
interface OutputPart {
  kind: "stdout" | "warning" | "error";
  text: string;
}

/**
 * Split a cell's output into what gp printed and its messages. A
 * message is a run of lines starting with `***`; one that says
 * `Warning:` is a warning, any other an error, and `Warning:` or `at
 * top-level:` starts a new one.
 */
function splitDiagnostics(text: string): OutputPart[] {
  const parts: OutputPart[] = [];
  for (const line of text.split(/\r?\n/)) {
    const last = parts[parts.length - 1];
    if (!kDiagnosticLine.test(line)) {
      if (last?.kind === "stdout") last.text += "\n" + line;
      else parts.push({ kind: "stdout", text: line });
      continue;
    }
    const warning = /\*\*\*\s+Warning:/.test(line);
    const starts = warning || /\*\*\*\s+at top-level:/.test(line);
    if (last && last.kind !== "stdout" && !starts) {
      last.text += "\n" + line;
    } else {
      parts.push({ kind: warning ? "warning" : "error", text: line });
    }
  }
  return parts.filter((p) => trimOutput(p.text) !== "");
}

function trimOutput(s: string): string {
  return s.replace(/^\s*\n/, "").replace(/\s+$/, "");
}

/** A fence longer than any run of backticks in the content. */
function fence(content: string): string {
  let longest = 0;
  for (const m of content.matchAll(/^`{3,}/gm)) {
    longest = Math.max(longest, m[0].length);
  }
  return "`".repeat(Math.max(3, longest + 1));
}

function codeBlock(content: string, attrs: string): string {
  const f = fence(content);
  return `${f}${attrs}\n${content}\n${f}\n`;
}

/**
 * gp has no notion of a "current figure": a plot reaches us because the
 * author called plothexport("svg", ...) or plotexport("svg", ...),
 * whose value is the SVG document itself. So a cell produced a figure
 * exactly when its output is an SVG document.
 */
const kSvgStart =
  /^\s*(<\?xml[^>]*\?>\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i;

function isSvg(text: string): boolean {
  return kSvgStart.test(text);
}

/**
 * gp prints the value of a t_STR wrapped in double quotes, so
 * `plothexport("svg", ...)` arrives as `"<svg ...>"` while
 * `print(plothexport(...))` arrives raw. Accept both.
 */
function unquoteGpString(text: string): string {
  const t = text.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return t;
}

/** Strip the XML prolog: an inline <svg> must not carry one. */
function svgForInlineUse(svg: string, opts: CellOptions): string {
  let out = svg.replace(/^\s*<\?xml[^>]*\?>\s*/i, "")
    .replace(/^\s*<!DOCTYPE[^>]*>\s*/i, "")
    .trim();
  if (opts.figAlt) {
    out = out.replace(
      /<svg\b/i,
      `<svg role="img" aria-label="${attrEscape(opts.figAlt)}"`,
    );
  } else {
    out = out.replace(/<svg\b/i, '<svg role="img"');
  }
  if (opts.figWidth) {
    out = out.replace(
      /<svg\b/i,
      `<svg style="width:${attrEscape(opts.figWidth)};height:auto"`,
    );
  }
  return out;
}

function attrEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(
    /</g,
    "&lt;",
  );
}

/**
 * Inline code: `` `{gp} expr` `` in prose. Quarto's own inline syntax,
 * matched only outside fenced blocks so that a documentation page may
 * show the syntax without it being evaluated.
 *
 * The opening backtick must stand alone, and the expression must be
 * separated from {gp} by whitespace and not be blank (Quarto's own
 * rule). Otherwise the last backtick of a fence shown in prose, as in `
 * ```{gp} `, opens a match and the span is replaced by the output of an
 * empty expression.
 */
const kInlineGp = /(?<!`)`\{gp\}\s+([^`\s][^`]*)`(?!`)/g;

/** Split markdown into fenced code and prose; prose is scanned. */
function proseRuns(md: string): { text: string; code: boolean }[] {
  const runs: { text: string; code: boolean }[] = [];
  const fence = /^(\s*)(`{3,}|~{3,}).*$/gm;
  let at = 0;
  let open: string | null = null;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(md)) !== null) {
    const marker = m[2];
    if (open === null) {
      runs.push({ text: md.slice(at, m.index), code: false });
      at = m.index;
      open = marker[0].repeat(marker.length);
    } else if (marker[0] === open[0] && marker.length >= open.length) {
      const end = m.index + m[0].length;
      runs.push({ text: md.slice(at, end), code: true });
      at = end;
      open = null;
    }
  }
  runs.push({ text: md.slice(at), code: open !== null });
  return runs;
}

function findInlineExpressions(md: string): string[] {
  const found: string[] = [];
  for (const run of proseRuns(md)) {
    if (run.code) continue;
    for (const m of run.text.matchAll(kInlineGp)) found.push(m[1].trim());
  }
  return found;
}

function substituteInline(md: string, values: string[]): string {
  let i = 0;
  return proseRuns(md).map((run) => {
    if (run.code) return run.text;
    return run.text.replace(kInlineGp, () => values[i++] ?? "");
  }).join("");
}

/**
 * A figure for an HTML-ish format: the SVG goes straight into the page,
 * so nothing has to be written to disk and the plot stays sharp at any
 * zoom.
 *
 * With a label the figure is emitted as a Quarto figure div so that
 * cross-references (@fig-...) work; without one it is plain cell
 * output.
 */
function emitHtmlFigure(svg: string, opts: CellOptions): string {
  const raw = "```{=html}\n" + svgForInlineUse(svg, opts) + "\n```\n";
  if (opts.label) {
    return `\n::: {#${opts.label}}\n${raw}\n${opts.figCap ?? ""}\n:::\n`;
  }
  const caption = opts.figCap
    ? `\n\n<p class="figure-caption">${attrEscape(opts.figCap)}</p>\n`
    : "";
  return `\n::: {.cell-output .cell-output-display}\n${raw}${caption}:::\n`;
}

/**
 * A figure for every other format: the SVG is written next to the
 * document, in the same _files directory Quarto already cleans up, and
 * referenced as an image.
 */
function emitFileFigure(path: string, opts: CellOptions): string {
  const attrs: string[] = [];
  if (opts.label) attrs.push(`#${opts.label}`);
  if (opts.figWidth) attrs.push(`width=${opts.figWidth}`);
  const attr = attrs.length ? `{${attrs.join(" ")}}` : "";
  const cap = opts.figCap ?? "";
  const alt = opts.figAlt ?? cap;
  return `\n::: {.cell-output .cell-output-display}\n![${
    cap || alt
  }](${path})${attr}\n:::\n`;
}

function emitCell(
  code: string,
  output: string | undefined,
  opts: CellOptions,
  emitFigure?: (svg: string, opts: CellOptions) => string,
  nonce = "",
): string {
  if (!opts.include) return "";

  const parts: string[] = [];
  if (opts.echo) {
    const classes = [kHighlightLanguage, "cell-code", ...opts.classes]
      .map((c) => `.${c}`).join(" ");
    const attr = opts.filename
      ? `${classes} filename="${opts.filename}"`
      : classes;
    parts.push(codeBlock(code.replace(/\s+$/, ""), ` {${attr}}`));
  }

  const text = output === undefined ? "" : trimOutput(output);
  if (text.length > 0 && opts.output !== false) {
    const unquoted = unquoteGpString(text);
    if (emitFigure && isSvg(unquoted)) {
      parts.push(emitFigure(unquoted, opts));
    } else if (opts.output === "asis") {
      parts.push("\n" + text + "\n");
    } else {
      for (const piece of splitTex(text, nonce)) {
        if (piece.math !== undefined) {
          parts.push("\n::: {.cell-output .cell-output-display}\n");
          parts.push(`$$\n${piece.math}\n$$\n`);
          parts.push(":::\n");
          continue;
        }
        for (const part of splitDiagnostics(piece.text!)) {
          if (part.kind === "warning" && !opts.warning) continue;
          const kind = {
            stdout: "cell-output-stdout",
            warning: "cell-output-stderr",
            error: "cell-output-error",
          }[part.kind];
          parts.push(`\n::: {.cell-output .${kind}}\n`);
          parts.push(codeBlock(trimOutput(part.text), ""));
          parts.push(":::\n");
        }
      }
    }
  }

  if (parts.length === 0) return "";
  return `\n::: {.cell}\n${parts.join("")}:::\n\n`;
}

// ---------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------

/**
 * Where figures for `input` are written: the `<stem>_files` directory
 * Quarto already knows how to copy next to the output and clean up
 * afterwards.
 */
function figureDir(input: string): {
  absolute: string;
  relative: string;
  supporting: string;
} {
  const sep = input.includes("\\") && !input.includes("/") ? "\\" : "/";
  const at = input.lastIndexOf(sep);
  const dir = at === -1 ? "." : input.slice(0, at);
  const base = (at === -1 ? input : input.slice(at + 1)).replace(
    /\.[^.]+$/,
    "",
  );
  const supporting = `${dir}${sep}${base}_files`;
  return {
    absolute: `${supporting}${sep}figure-gp`,
    relative: `${base}_files/figure-gp`,
    supporting,
  };
}

/** The directory of this engine's files, where pari-gp.xml is. */
function extensionDir(): string {
  const url = new URL(".", import.meta.url);
  const path = decodeURIComponent(url.pathname);
  // file:///D:/x has the pathname /D:/x; on Windows the path is D:/x
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
}

/**
 * The path to hand pandoc for the syntax definition, relative to the
 * document.
 *
 * It has to be relative because a frozen execution result is stored in
 * `_freeze/`, which is committed and replayed on other machines and in
 * CI. An absolute path baked in there would not exist on the next
 * machine, and the document would lose its highlighting or fail to
 * render.
 *
 * The base is `options.cwd`, which is the document's own directory —
 * and is also what pandoc runs in. `options.target.input` is *not*
 * usable here: it is absolute when the file is part of a project render
 * but relative when it is rendered on its own.
 */
function syntaxDefinitionPath(documentDir: string): string {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const target = norm(extensionDir() + kSyntaxDefinition).split("/");
  const from = norm(documentDir).split("/");

  // different roots (drive letters compare without case: D: is d:)
  if (from[0].toLowerCase() !== target[0].toLowerCase()) {
    return target.join("/");
  }
  from[0] = target[0];
  let i = 0;
  while (i < from.length && i < target.length && from[i] === target[i]) i += 1;
  const rel = [...new Array(from.length - i).fill(".."), ...target.slice(i)];
  return rel.length > 0 ? rel.join("/") : target.join("/");
}

const pariGpEngine: ExecutionEngineDiscovery = {
  init: (quartoAPI: QuartoAPI) => {
    quarto = quartoAPI;
  },

  name: kEngineName,
  defaultExt: ".qmd",
  defaultYaml: () => ["engine: pari-gp"],
  defaultContent: () => [
    "```{gp}",
    "p = nextprime(10^30)",
    "factor(p - 1)",
    "```",
  ],
  validExtensions: () => [],

  claimsFile: (_file: string, _ext: string) => false,

  claimsLanguage: (language: string, _firstClass?: string): boolean | number =>
    language.toLowerCase() === kCellLanguage,

  canFreeze: true,
  generatesFigures: true,

  launch: (_context: EngineProjectContext): ExecutionEngineInstance => {
    return {
      name: kEngineName,
      canFreeze: true,

      markdownForFile: (file: string): Promise<MappedString> =>
        Promise.resolve(quarto.mappedString.fromFile(file)),

      target: (file: string, _quiet?: boolean, markdown?: MappedString) => {
        const md = markdown ?? quarto.mappedString.fromFile(file);
        const target: ExecutionTarget = {
          source: file,
          input: file,
          markdown: md,
          metadata: quarto.markdownRegex.extractYaml(md.value),
        };
        return Promise.resolve(target);
      },

      partitionedMarkdown: (file: string) =>
        Promise.resolve(
          quarto.markdownRegex.partition(Deno.readTextFileSync(file)),
        ),

      execute: async (options: ExecuteOptions): Promise<ExecuteResult> => {
        const cfg = readConfig(
          options.format?.metadata ?? options.target.metadata,
        );
        const chunks = await quarto.markdownRegex.breakQuartoMd(
          options.target.markdown,
        );

        // Pass 1: collect the code of every cell we are going to run.
        const cells = chunks.cells.map((cell) => {
          const isGp = typeof cell.cell_type === "object" &&
            cell.cell_type.language === kCellLanguage;
          if (!isGp) return { gp: false as const, cell };
          const opts = readCellOptions(
            cell.options as Record<string, unknown> | undefined,
            cfg,
          );
          return { gp: true as const, cell, opts };
        });

        // Inline expressions are queued in document order together with
        // the cells, so that `` `{gp} p` `` in prose sees exactly the
        // state the cells above it left behind.
        const inlineCounts = new Map<number, number>();
        const toRun: string[] = [];
        const nonce = Math.random().toString(36).slice(2, 10);
        cells.forEach((c, i) => {
          if (c.gp) {
            if (!c.opts.eval) return;
            let source = c.cell.source.value;
            if (c.opts.export) {
              source = exportCell(source, c.opts.export, nonce);
            }
            toRun.push(
              c.opts.output === "latex" ? latexCell(source, nonce) : source,
            );
            return;
          }
          if (c.cell.cell_type === "raw") return; // the YAML front matter
          const exprs = findInlineExpressions(c.cell.sourceVerbatim.value);
          if (exprs.length === 0) return;
          inlineCounts.set(i, exprs.length);
          // tex(...) prints its own formula; print() around it would
          // add the 0 gp prints for a function that returns nothing
          for (const e of exprs) {
            toRun.push(/^tex\s*\(/.test(e) ? e : `print(${e})`);
          }
        });

        const run = await runGp(toRun, cfg, options.cwd, nonce);

        // An SVG goes straight into an HTML page; every other format
        // needs a file on disk to point an image at.
        const htmlish = /html|revealjs|epub/i.test(
          options.format?.pandoc?.to ?? "html",
        );
        const figuresDir = figureDir(options.target.input);
        const supporting: string[] = [];
        let figureCount = 0;

        const emitFigure = (svg: string, opts: CellOptions): string => {
          if (htmlish) return emitHtmlFigure(svg, opts);
          figureCount += 1;
          const name = `${opts.label ?? `figure-${figureCount}`}.svg`;
          Deno.mkdirSync(figuresDir.absolute, { recursive: true });
          Deno.writeTextFileSync(`${figuresDir.absolute}/${name}`, svg);
          if (!supporting.includes(figuresDir.supporting)) {
            supporting.push(figuresDir.supporting);
          }
          return emitFileFigure(`${figuresDir.relative}/${name}`, opts);
        };

        // Pass 2: rebuild the document.
        const out: string[] = [];
        let runIndex = 0;
        for (const [i, c] of cells.entries()) {
          if (!c.gp) {
            const n = inlineCounts.get(i) ?? 0;
            if (n === 0) {
              out.push(c.cell.sourceVerbatim.value);
            } else {
              // tex(x) inline is inline maths: $...$
              const values = run.outputs.slice(runIndex, runIndex + n)
                .map((v) =>
                  splitTex(trimOutput(v), nonce).map((p) =>
                    p.math !== undefined
                      ? `$${p.math}$`
                      : trimOutput(p.text!).replace(/\s*\n\s*/g, " ")
                  ).join(" ").trim()
                );
              runIndex += n;
              out.push(substituteInline(c.cell.sourceVerbatim.value, values));
            }
            continue;
          }
          const code = c.cell.source.value;
          let result = c.opts.eval ? run.outputs[runIndex++] : undefined;
          if (result !== undefined && c.opts.export) {
            const taken = takeExport(result, nonce);
            result = taken.output;
            writeExport(
              c.opts.export,
              taken.data,
              options.cwd,
              c.cell.cellStartLine,
            );
          }
          if (result !== undefined && c.opts.output === "latex") {
            result = applyLastLatex(result, nonce);
          }

          if (result !== undefined && isGpError(result) && !c.opts.error) {
            throw new Error(
              `PARI/GP error in a {gp} cell${
                c.cell.cellStartLine ? ` at line ${c.cell.cellStartLine}` : ""
              }:\n\n${trimOutput(result)}\n\n` +
                `Set "#| error: true" on the cell (or "error: true" under ` +
                `"pari-gp:" in the front matter) to show the error in the ` +
                `rendered document instead of stopping.`,
            );
          }
          out.push(emitCell(code, result, c.opts, emitFigure, nonce));
        }

        if (run.truncated) {
          throw new Error(
            "PARI/GP exited before the end of the document. A cell most " +
              "likely left a construct open (an unbalanced brace, " +
              "bracket or " +
              "string), or called quit().",
          );
        }

        const result: ExecuteResult = {
          engine: kEngineName,
          markdown: out.join(""),
          supporting,
          filters: [],
        };

        // Hand pandoc the syntax definition so ```{gp} cells are
        // highlighted without the author having to wire up
        // `syntax-definitions` by hand.
        if (cfg.highlight) {
          const xml = syntaxDefinitionPath(options.cwd);
          const existing = options.format?.pandoc?.["syntax-definitions"];
          const defs = Array.isArray(existing)
            ? [...existing as string[]]
            : [];
          if (!defs.some((d) => String(d).endsWith(kSyntaxDefinition))) {
            defs.push(xml);
          }
          result.pandoc = { "syntax-definitions": defs };
        }

        return result;
      },

      dependencies: (_options: DependenciesOptions) =>
        Promise.resolve({ includes: {} }),

      postprocess: (_options: PostProcessOptions) => Promise.resolve(),
    };
  },
};

export default pariGpEngine;
