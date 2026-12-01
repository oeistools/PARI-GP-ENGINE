// src/pari-gp.ts
var quarto;
var kEngineName = "pari-gp";
var kCellLanguage = "gp";
var kHighlightLanguage = "pari-gp";
var kSyntaxDefinition = "pari-gp.xml";
var kKillGraceMs = 5e3;
var kDefaultConfig = {
  path: "gp",
  args: [],
  timeout: 300,
  highlight: true,
  echo: true,
  output: true,
  error: false,
  warning: true,
  eval: true,
  include: true
};
function asBool(v, fallback) {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    if (/^(true|yes|on)$/i.test(v)) return true;
    if (/^(false|no|off)$/i.test(v)) return false;
  }
  return fallback;
}
function asNumber(v) {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) {
    return Number(v);
  }
  return void 0;
}
function badOption(name, value, expected) {
  return new Error(`pari-gp: "${name}: ${JSON.stringify(value)}" in the document front matter is not valid; it must be ${expected}.`);
}
function positiveNumber(name, v) {
  if (v === void 0 || v === null) return void 0;
  const n = asNumber(v);
  if (n === void 0 || !Number.isFinite(n) || n <= 0) {
    throw badOption(name, v, "a positive number of seconds");
  }
  return n;
}
function positiveInteger(name, v) {
  if (v === void 0 || v === null) return void 0;
  const n = asNumber(v);
  if (n === void 0 || !Number.isInteger(n) || n <= 0) {
    throw badOption(name, v, "a positive whole number");
  }
  return n;
}
function pariSize(name, v) {
  if (v === void 0 || v === null) return void 0;
  const text = String(v).trim();
  if (!/^\d+[kKmMgG]?$/.test(text) || /^0+[kKmMgG]?$/.test(text)) {
    throw badOption(name, v, 'a size such as 8000000, "64M" or "1G"');
  }
  return text;
}
function asStringArray(v) {
  if (Array.isArray(v)) return v.map((x) => String(x));
  if (typeof v === "string") return v.split(/\s+/).filter((s) => s.length > 0);
  return void 0;
}
function readConfig(metadata) {
  const cfg = {
    ...kDefaultConfig
  };
  const raw = metadata?.[kEngineName] ?? metadata?.["pari_gp"] ?? metadata?.["gp"];
  if (!raw || typeof raw !== "object") return cfg;
  const m = raw;
  if (typeof m.path === "string") cfg.path = m.path;
  const args = asStringArray(m.args);
  if (args) cfg.args = args;
  cfg.stacksize = pariSize("stacksize", m.stacksize) ?? cfg.stacksize;
  cfg.primelimit = pariSize("primelimit", m.primelimit) ?? cfg.primelimit;
  cfg.precision = positiveInteger("precision", m.precision) ?? cfg.precision;
  cfg.bitprecision = positiveInteger("bitprecision", m.bitprecision) ?? cfg.bitprecision;
  cfg.seriesprecision = positiveInteger("seriesprecision", m.seriesprecision) ?? cfg.seriesprecision;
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
function exportFile(v) {
  if (v === void 0 || v === null || v === false) return void 0;
  if (typeof v !== "string" || !/\.(json|csv)$/i.test(v)) {
    throw badOption("export", v, "a file name ending in .json or .csv");
  }
  return v;
}
function readCellOptions(raw, cfg) {
  const o = raw ?? {};
  let output = cfg.output;
  if (o.output === "asis" || o.results === "asis") output = "asis";
  else if (o.output === "latex") output = "latex";
  else if (o.output !== void 0) output = asBool(o.output, cfg.output);
  return {
    eval: asBool(o.eval, cfg.eval),
    echo: asBool(o.echo, cfg.echo),
    output,
    error: asBool(o.error, cfg.error),
    warning: asBool(o.warning, cfg.warning),
    include: asBool(o.include, cfg.include),
    classes: asStringArray(o.classes)?.map((c) => c.replace(/^\./, "")) ?? [],
    filename: typeof o.filename === "string" ? o.filename : void 0,
    export: exportFile(o.export),
    label: typeof o.label === "string" ? o.label : void 0,
    figCap: typeof o["fig-cap"] === "string" ? o["fig-cap"] : void 0,
    figAlt: typeof o["fig-alt"] === "string" ? o["fig-alt"] : void 0,
    figWidth: o["fig-width"] !== void 0 ? String(o["fig-width"]) : void 0
  };
}
var kMissingGp = (path) => `PARI/GP executable "${path}" was not found.

Install PARI/GP (https://pari.math.u-bordeaux.fr/download.html), or point the engine at it explicitly:

    ---
    engine: pari-gp
    pari-gp:
      path: /path/to/gp
    ---
`;
function shellQuote(s) {
  if (Deno.build.os === "windows") return `"${s}"`;
  return `'${s.replaceAll("'", `'\\''`)}'`;
}
function buildScript(codes, nonce, cfg) {
  const lines = [];
  lines.push(`default(colors, "no");`);
  lines.push(`default(timer, 0);`);
  lines.push(`default(breakloop, 0);`);
  lines.push(`default(readline, 0);`);
  lines.push(`default(echo, 0);`);
  lines.push(`default(linewrap, 0);`);
  if (cfg.stacksize) lines.push(`default(parisize, "${cfg.stacksize}");`);
  if (cfg.primelimit) lines.push(`default(primelimit, "${cfg.primelimit}");`);
  if (cfg.precision !== void 0) {
    lines.push(`default(realprecision, ${cfg.precision});`);
  }
  if (cfg.bitprecision !== void 0) {
    lines.push(`default(realbitprecision, ${cfg.bitprecision});`);
  }
  if (cfg.seriesprecision !== void 0) {
    lines.push(`default(seriesprecision, ${cfg.seriesprecision});`);
  }
  lines.push(`tex(x) = print("${texMark(nonce)}", strtex(x), "${texEnd(nonce)}"); return();`);
  lines.push(...exportHelpers(nonce));
  if (cfg.prelude) lines.push(cfg.prelude);
  lines.push(`print("${sentinel(nonce, -1)}")`);
  codes.forEach((code, i) => {
    lines.push(code.endsWith("\n") ? code.slice(0, -1) : code);
    lines.push(`print("${sentinel(nonce, i)}")`);
  });
  lines.push("quit");
  return lines.join("\n") + "\n";
}
function texMark(nonce) {
  return `<<<quarto-pari-gp-tex:${nonce}>>>`;
}
function texEnd(nonce) {
  return `<<<quarto-pari-gp-tex-end:${nonce}>>>`;
}
function lastMark(nonce, part) {
  return `<<<quarto-pari-gp-last-${part}:${nonce}>>>`;
}
function latexCell(code, nonce) {
  const saved = `qpg_output_${nonce}`;
  return [
    `${saved} = default(output); default(output, 0);`,
    code.endsWith("\n") ? code.slice(0, -1) : code,
    `iferr(print("${lastMark(nonce, "tex")}", strtex(%), "${lastMark(nonce, "raw")}", %, "${lastMark(nonce, "end")}"), qpg_error_${nonce}, );`,
    `default(output, ${saved});`
  ].join("\n");
}
function cleanTex(tex) {
  let s = tex.replace(/\s*\n\s*/g, " ").replaceAll("\\*", " ").trim();
  for (; ; ) {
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
    const rows = s.slice(open + 1, end).trim().replace(/\\cr\s*$/, "").replaceAll("\\cr", " \\\\");
    s = `${s.slice(0, at)}\\begin{pmatrix} ${rows.trim()} \\end{pmatrix}` + s.slice(end + 1);
  }
  return s.replace(/ {2,}/g, " ");
}
function splitTex(output, nonce) {
  const pieces = [];
  const mark = texMark(nonce);
  const end = texEnd(nonce);
  let rest = output;
  for (; ; ) {
    const at = rest.indexOf(mark);
    const stop = at === -1 ? -1 : rest.indexOf(end, at);
    if (stop === -1) break;
    pieces.push({
      text: rest.slice(0, at)
    });
    pieces.push({
      math: cleanTex(rest.slice(at + mark.length, stop))
    });
    rest = rest.slice(stop + end.length).replace(/^\r?\n/, "");
  }
  pieces.push({
    text: rest
  });
  return pieces.filter((p) => p.math !== void 0 || trimOutput(p.text) !== "");
}
function applyLastLatex(output, nonce) {
  const tex = lastMark(nonce, "tex");
  const at = output.lastIndexOf(tex);
  if (at === -1) return output;
  const raw = output.indexOf(lastMark(nonce, "raw"), at);
  const end = output.indexOf(lastMark(nonce, "end"), raw);
  if (raw === -1 || end === -1) return output;
  const texText = output.slice(at + tex.length, raw);
  const rawText = output.slice(raw + lastMark(nonce, "raw").length, end).trim();
  const before = output.slice(0, at).replace(/\s+$/, "");
  const lines = before.split(/\r?\n/);
  if (rawText === "" || lines[lines.length - 1].trim() !== rawText) {
    return before;
  }
  lines.pop();
  return lines.join("\n") + `
${texMark(nonce)}${texText}${texEnd(nonce)}`;
}
function exportMark(nonce, part) {
  return `<<<quarto-pari-gp-export-${part}:${nonce}>>>`;
}
function exportHelpers(n) {
  return [
    String.raw`qpg_jstr_${n}(s) = Str("\"", strjoin(strsplit(strjoin(` + String.raw`strsplit(s, "\\"), "\\\\"), "\""), "\\\""), "\"");`,
    String.raw`qpg_json_${n}(x) = my(t = type(x)); if(t == "t_INT", ` + String.raw`if(abs(x) < 2^53, Str(x), qpg_jstr_${n}(Str(x))), ` + String.raw`t == "t_VEC" || t == "t_COL" || t == "t_LIST", ` + String.raw`Str("[", strjoin(apply(qpg_json_${n}, Vec(x)), ","), "]"), ` + String.raw`t == "t_MAT", Str("[", strjoin(vector(matsize(x)[1], i, ` + String.raw`qpg_json_${n}(x[i, ])), ","), "]"), ` + String.raw`t == "t_STR", qpg_jstr_${n}(x), qpg_jstr_${n}(Str(x)));`,
    String.raw`qpg_field_${n}(v) = my(s = if(type(v) == "t_STR", v, Str(v))); ` + String.raw`if(#strsplit(s, ",") > 1 || #strsplit(s, "\"") > 1, ` + String.raw`Str("\"", strjoin(strsplit(s, "\""), "\"\""), "\""), s);`,
    String.raw`qpg_row_${n}(v) = strjoin(apply(qpg_field_${n}, Vec(v)), ",");`,
    String.raw`qpg_csv_${n}(x) = my(t = type(x)); if(t == "t_MAT", ` + String.raw`strjoin(vector(matsize(x)[1], i, qpg_row_${n}(x[i, ])), "\n"), ` + String.raw`t == "t_VEC" || t == "t_COL" || t == "t_LIST", my(v = Vec(x)); ` + String.raw`if(#v && type(v[1]) == "t_VEC", strjoin(apply(qpg_row_${n}, v), ` + String.raw`"\n"), strjoin(apply(qpg_field_${n}, v), "\n")), ` + String.raw`qpg_field_${n}(x));`
  ];
}
function exportCell(code, file, nonce) {
  const fn = file.toLowerCase().endsWith(".csv") ? "qpg_csv" : "qpg_json";
  const none = exportMark(nonce, "none");
  return [
    `"${none}"`,
    code.endsWith("\n") ? code.slice(0, -1) : code,
    `if(type(%) == "t_STR" && % == "${none}", print("${none}"), print("${exportMark(nonce, "start")}", ${fn}_${nonce}(%), "${exportMark(nonce, "end")}"));`
  ].join("\n");
}
function takeExport(output, nonce) {
  const none = exportMark(nonce, "none");
  output = output.replace(`"${none}"
`, "").replace(`"${none}"`, "");
  if (output.includes(none)) {
    return {
      output: output.replace(`${none}
`, "").replace(none, ""),
      data: null
    };
  }
  const start = exportMark(nonce, "start");
  const end = exportMark(nonce, "end");
  const at = output.lastIndexOf(start);
  const stop = at === -1 ? -1 : output.indexOf(end, at);
  if (stop === -1) return {
    output,
    data: null
  };
  return {
    output: output.slice(0, at) + output.slice(stop + end.length).replace(/^\r?\n/, ""),
    data: output.slice(at + start.length, stop)
  };
}
function writeExport(file, data, cwd, line) {
  const where = line ? ` (cell at line ${line})` : "";
  if (data === null) {
    throw new Error(`pari-gp: "export: ${file}"${where} needs a value to export, but the cell has no statement (only comments or nothing). The value exported is that of the cell's last statement, as gp's % gives it.`);
  }
  let text = data.trim();
  if (/\.json$/i.test(file)) {
    text = JSON.stringify(JSON.parse(text), null, 2);
  }
  const path = file.startsWith("/") ? file : `${cwd}/${file}`;
  Deno.writeTextFileSync(path, text + "\n");
}
function sentinel(nonce, i) {
  return `<<<quarto-pari-gp:${nonce}:${i}>>>`;
}
async function runGp(codes, cfg, cwd, nonce) {
  if (codes.length === 0) return {
    outputs: [],
    truncated: false
  };
  const script = buildScript(codes, nonce, cfg);
  const gpArgs = [
    "-q",
    "-f",
    ...cfg.args
  ].map(shellQuote).join(" ");
  const cmdline = `${shellQuote(cfg.path)} ${gpArgs} 2>&1`;
  const windows = Deno.build.os === "windows";
  const [exe, args] = windows ? [
    "cmd",
    [
      "/d",
      "/s",
      "/c",
      `"${cmdline}"`
    ]
  ] : [
    "/bin/sh",
    [
      "-c",
      `exec ${cmdline}`
    ]
  ];
  const controller = new AbortController();
  let child;
  const timer = setTimeout(() => {
    if (windows && child) {
      new Deno.Command("taskkill", {
        args: [
          "/T",
          "/F",
          "/PID",
          String(child.pid)
        ],
        stdout: "null",
        stderr: "null"
      }).spawn();
    }
    controller.abort();
  }, cfg.timeout * 1e3);
  let stdout;
  try {
    child = new Deno.Command(exe, {
      args,
      windowsRawArguments: windows,
      cwd,
      stdin: "piped",
      stdout: "piped",
      stderr: "null",
      signal: controller.signal
    }).spawn();
    const writing = (async () => {
      const writer = child.stdin.getWriter();
      try {
        await writer.write(new TextEncoder().encode(script));
      } finally {
        await writer.close().catch(() => {
        });
      }
    })();
    const gaveUp = new Promise((_, reject) => {
      controller.signal.addEventListener("abort", () => {
        setTimeout(() => reject(new Error("aborted")), kKillGraceMs);
      });
    });
    gaveUp.catch(() => {
    });
    const result = await Promise.race([
      child.output(),
      gaveUp
    ]);
    await writing.catch(() => {
    });
    stdout = new TextDecoder().decode(result.stdout);
    if (controller.signal.aborted) throw new Error("aborted");
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) {
      throw new Error(kMissingGp(cfg.path));
    }
    if (controller.signal.aborted) {
      throw new Error(`PARI/GP did not finish within ${cfg.timeout}s. Raise the limit with "pari-gp: { timeout: <seconds> }" in the document front matter.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (/(command not found|not recognized as an internal)/i.test(stdout) && !stdout.includes(sentinel(nonce, 0))) {
    throw new Error(kMissingGp(cfg.path));
  }
  const outputs = [];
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
  return {
    outputs,
    truncated
  };
}
var kDiagnosticLine = /^\s*\*\*\*/;
function isGpError(text) {
  return text.split(/\r?\n/).some((line) => kDiagnosticLine.test(line) && !/\*\*\*\s+Warning:/.test(line));
}
function splitDiagnostics(text) {
  const parts = [];
  for (const line of text.split(/\r?\n/)) {
    const last = parts[parts.length - 1];
    if (!kDiagnosticLine.test(line)) {
      if (last?.kind === "stdout") last.text += "\n" + line;
      else parts.push({
        kind: "stdout",
        text: line
      });
      continue;
    }
    const warning = /\*\*\*\s+Warning:/.test(line);
    const starts = warning || /\*\*\*\s+at top-level:/.test(line);
    if (last && last.kind !== "stdout" && !starts) {
      last.text += "\n" + line;
    } else {
      parts.push({
        kind: warning ? "warning" : "error",
        text: line
      });
    }
  }
  return parts.filter((p) => trimOutput(p.text) !== "");
}
function trimOutput(s) {
  return s.replace(/^\s*\n/, "").replace(/\s+$/, "");
}
function fence(content) {
  let longest = 0;
  for (const m of content.matchAll(/^`{3,}/gm)) {
    longest = Math.max(longest, m[0].length);
  }
  return "`".repeat(Math.max(3, longest + 1));
}
function codeBlock(content, attrs) {
  const f = fence(content);
  return `${f}${attrs}
${content}
${f}
`;
}
var kSvgStart = /^\s*(<\?xml[^>]*\?>\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i;
function isSvg(text) {
  return kSvgStart.test(text);
}
function unquoteGpString(text) {
  const t = text.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return t;
}
function svgForInlineUse(svg, opts) {
  let out = svg.replace(/^\s*<\?xml[^>]*\?>\s*/i, "").replace(/^\s*<!DOCTYPE[^>]*>\s*/i, "").trim();
  if (opts.figAlt) {
    out = out.replace(/<svg\b/i, `<svg role="img" aria-label="${attrEscape(opts.figAlt)}"`);
  } else {
    out = out.replace(/<svg\b/i, '<svg role="img"');
  }
  if (opts.figWidth) {
    out = out.replace(/<svg\b/i, `<svg style="width:${attrEscape(opts.figWidth)};height:auto"`);
  }
  return out;
}
function attrEscape(s) {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
var kInlineGp = /(?<!`)`\{gp\}\s+([^`\s][^`]*)`(?!`)/g;
function proseRuns(md) {
  const runs = [];
  const fence2 = /^(\s*)(`{3,}|~{3,}).*$/gm;
  let at = 0;
  let open = null;
  let m;
  while ((m = fence2.exec(md)) !== null) {
    const marker = m[2];
    if (open === null) {
      runs.push({
        text: md.slice(at, m.index),
        code: false
      });
      at = m.index;
      open = marker[0].repeat(marker.length);
    } else if (marker[0] === open[0] && marker.length >= open.length) {
      const end = m.index + m[0].length;
      runs.push({
        text: md.slice(at, end),
        code: true
      });
      at = end;
      open = null;
    }
  }
  runs.push({
    text: md.slice(at),
    code: open !== null
  });
  return runs;
}
function findInlineExpressions(md) {
  const found = [];
  for (const run of proseRuns(md)) {
    if (run.code) continue;
    for (const m of run.text.matchAll(kInlineGp)) found.push(m[1].trim());
  }
  return found;
}
function substituteInline(md, values) {
  let i = 0;
  return proseRuns(md).map((run) => {
    if (run.code) return run.text;
    return run.text.replace(kInlineGp, () => values[i++] ?? "");
  }).join("");
}
function emitHtmlFigure(svg, opts) {
  const raw = "```{=html}\n" + svgForInlineUse(svg, opts) + "\n```\n";
  if (opts.label) {
    return `
::: {#${opts.label}}
${raw}
${opts.figCap ?? ""}
:::
`;
  }
  const caption = opts.figCap ? `

<p class="figure-caption">${attrEscape(opts.figCap)}</p>
` : "";
  return `
::: {.cell-output .cell-output-display}
${raw}${caption}:::
`;
}
function emitFileFigure(path, opts) {
  const attrs = [];
  if (opts.label) attrs.push(`#${opts.label}`);
  if (opts.figWidth) attrs.push(`width=${opts.figWidth}`);
  const attr = attrs.length ? `{${attrs.join(" ")}}` : "";
  const cap = opts.figCap ?? "";
  const alt = opts.figAlt ?? cap;
  return `
::: {.cell-output .cell-output-display}
![${cap || alt}](${path})${attr}
:::
`;
}
function emitCell(code, output, opts, emitFigure, nonce = "") {
  if (!opts.include) return "";
  const parts = [];
  if (opts.echo) {
    const classes = [
      kHighlightLanguage,
      "cell-code",
      ...opts.classes
    ].map((c) => `.${c}`).join(" ");
    const attr = opts.filename ? `${classes} filename="${opts.filename}"` : classes;
    parts.push(codeBlock(code.replace(/\s+$/, ""), ` {${attr}}`));
  }
  const text = output === void 0 ? "" : trimOutput(output);
  if (text.length > 0 && opts.output !== false) {
    const unquoted = unquoteGpString(text);
    if (emitFigure && isSvg(unquoted)) {
      parts.push(emitFigure(unquoted, opts));
    } else if (opts.output === "asis") {
      parts.push("\n" + text + "\n");
    } else {
      for (const piece of splitTex(text, nonce)) {
        if (piece.math !== void 0) {
          parts.push("\n::: {.cell-output .cell-output-display}\n");
          parts.push(`$$
${piece.math}
$$
`);
          parts.push(":::\n");
          continue;
        }
        for (const part of splitDiagnostics(piece.text)) {
          if (part.kind === "warning" && !opts.warning) continue;
          const kind = {
            stdout: "cell-output-stdout",
            warning: "cell-output-stderr",
            error: "cell-output-error"
          }[part.kind];
          parts.push(`
::: {.cell-output .${kind}}
`);
          parts.push(codeBlock(trimOutput(part.text), ""));
          parts.push(":::\n");
        }
      }
    }
  }
  if (parts.length === 0) return "";
  return `
::: {.cell}
${parts.join("")}:::

`;
}
function figureDir(input) {
  const sep = input.includes("\\") && !input.includes("/") ? "\\" : "/";
  const at = input.lastIndexOf(sep);
  const dir = at === -1 ? "." : input.slice(0, at);
  const base = (at === -1 ? input : input.slice(at + 1)).replace(/\.[^.]+$/, "");
  const supporting = `${dir}${sep}${base}_files`;
  return {
    absolute: `${supporting}${sep}figure-gp`,
    relative: `${base}_files/figure-gp`,
    supporting
  };
}
function extensionDir() {
  const url = new URL(".", import.meta.url);
  const path = decodeURIComponent(url.pathname);
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
}
function syntaxDefinitionPath(documentDir) {
  const norm = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const target = norm(extensionDir() + kSyntaxDefinition).split("/");
  const from = norm(documentDir).split("/");
  if (from[0].toLowerCase() !== target[0].toLowerCase()) {
    return target.join("/");
  }
  from[0] = target[0];
  let i = 0;
  while (i < from.length && i < target.length && from[i] === target[i]) i += 1;
  const rel = [
    ...new Array(from.length - i).fill(".."),
    ...target.slice(i)
  ];
  return rel.length > 0 ? rel.join("/") : target.join("/");
}
var pariGpEngine = {
  init: (quartoAPI) => {
    quarto = quartoAPI;
  },
  name: kEngineName,
  defaultExt: ".qmd",
  defaultYaml: () => [
    "engine: pari-gp"
  ],
  defaultContent: () => [
    "```{gp}",
    "p = nextprime(10^30)",
    "factor(p - 1)",
    "```"
  ],
  validExtensions: () => [],
  claimsFile: (_file, _ext) => false,
  claimsLanguage: (language, _firstClass) => language.toLowerCase() === kCellLanguage,
  canFreeze: true,
  generatesFigures: true,
  launch: (_context) => {
    return {
      name: kEngineName,
      canFreeze: true,
      markdownForFile: (file) => Promise.resolve(quarto.mappedString.fromFile(file)),
      target: (file, _quiet, markdown) => {
        const md = markdown ?? quarto.mappedString.fromFile(file);
        const target = {
          source: file,
          input: file,
          markdown: md,
          metadata: quarto.markdownRegex.extractYaml(md.value)
        };
        return Promise.resolve(target);
      },
      partitionedMarkdown: (file) => Promise.resolve(quarto.markdownRegex.partition(Deno.readTextFileSync(file))),
      execute: async (options) => {
        const cfg = readConfig(options.format?.metadata ?? options.target.metadata);
        const chunks = await quarto.markdownRegex.breakQuartoMd(options.target.markdown);
        const cells = chunks.cells.map((cell) => {
          const isGp = typeof cell.cell_type === "object" && cell.cell_type.language === kCellLanguage;
          if (!isGp) return {
            gp: false,
            cell
          };
          const opts = readCellOptions(cell.options, cfg);
          return {
            gp: true,
            cell,
            opts
          };
        });
        const inlineCounts = /* @__PURE__ */ new Map();
        const toRun = [];
        const nonce = Math.random().toString(36).slice(2, 10);
        cells.forEach((c, i) => {
          if (c.gp) {
            if (!c.opts.eval) return;
            let source = c.cell.source.value;
            if (c.opts.export) {
              source = exportCell(source, c.opts.export, nonce);
            }
            toRun.push(c.opts.output === "latex" ? latexCell(source, nonce) : source);
            return;
          }
          if (c.cell.cell_type === "raw") return;
          const exprs = findInlineExpressions(c.cell.sourceVerbatim.value);
          if (exprs.length === 0) return;
          inlineCounts.set(i, exprs.length);
          for (const e of exprs) {
            toRun.push(/^tex\s*\(/.test(e) ? e : `print(${e})`);
          }
        });
        const run = await runGp(toRun, cfg, options.cwd, nonce);
        const htmlish = /html|revealjs|epub/i.test(options.format?.pandoc?.to ?? "html");
        const figuresDir = figureDir(options.target.input);
        const supporting = [];
        let figureCount = 0;
        const emitFigure = (svg, opts) => {
          if (htmlish) return emitHtmlFigure(svg, opts);
          figureCount += 1;
          const name = `${opts.label ?? `figure-${figureCount}`}.svg`;
          Deno.mkdirSync(figuresDir.absolute, {
            recursive: true
          });
          Deno.writeTextFileSync(`${figuresDir.absolute}/${name}`, svg);
          if (!supporting.includes(figuresDir.supporting)) {
            supporting.push(figuresDir.supporting);
          }
          return emitFileFigure(`${figuresDir.relative}/${name}`, opts);
        };
        const out = [];
        let runIndex = 0;
        for (const [i, c] of cells.entries()) {
          if (!c.gp) {
            const n = inlineCounts.get(i) ?? 0;
            if (n === 0) {
              out.push(c.cell.sourceVerbatim.value);
            } else {
              const values = run.outputs.slice(runIndex, runIndex + n).map((v) => splitTex(trimOutput(v), nonce).map((p) => p.math !== void 0 ? `$${p.math}$` : trimOutput(p.text).replace(/\s*\n\s*/g, " ")).join(" ").trim());
              runIndex += n;
              out.push(substituteInline(c.cell.sourceVerbatim.value, values));
            }
            continue;
          }
          const code = c.cell.source.value;
          let result2 = c.opts.eval ? run.outputs[runIndex++] : void 0;
          if (result2 !== void 0 && c.opts.export) {
            const taken = takeExport(result2, nonce);
            result2 = taken.output;
            writeExport(c.opts.export, taken.data, options.cwd, c.cell.cellStartLine);
          }
          if (result2 !== void 0 && c.opts.output === "latex") {
            result2 = applyLastLatex(result2, nonce);
          }
          if (result2 !== void 0 && isGpError(result2) && !c.opts.error) {
            throw new Error(`PARI/GP error in a {gp} cell${c.cell.cellStartLine ? ` at line ${c.cell.cellStartLine}` : ""}:

${trimOutput(result2)}

Set "#| error: true" on the cell (or "error: true" under "pari-gp:" in the front matter) to show the error in the rendered document instead of stopping.`);
          }
          out.push(emitCell(code, result2, c.opts, emitFigure, nonce));
        }
        if (run.truncated) {
          throw new Error("PARI/GP exited before the end of the document. A cell most likely left a construct open (an unbalanced brace, bracket or string), or called quit().");
        }
        const result = {
          engine: kEngineName,
          markdown: out.join(""),
          supporting,
          filters: []
        };
        if (cfg.highlight) {
          const xml = syntaxDefinitionPath(options.cwd);
          const existing = options.format?.pandoc?.["syntax-definitions"];
          const defs = Array.isArray(existing) ? [
            ...existing
          ] : [];
          if (!defs.some((d) => String(d).endsWith(kSyntaxDefinition))) {
            defs.push(xml);
          }
          result.pandoc = {
            "syntax-definitions": defs
          };
        }
        return result;
      },
      dependencies: (_options) => Promise.resolve({
        includes: {}
      }),
      postprocess: (_options) => Promise.resolve()
    };
  }
};
var pari_gp_default = pariGpEngine;
export {
  pari_gp_default as default
};
