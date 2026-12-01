import { zipSync } from 'fflate';
import { CodeBlock, EvaluatedDocument, EvaluatedTable } from '../../engine/parser/types';
import {
  buildPythonBlockCacheKeys,
  isPythonCodeLanguage,
} from '../../engine/python/reactivePythonBridge';
import { CellOutput, normalizeMultiline } from '../../types/nbformat';
import { CachedPythonBlockOutput } from '../storage/NotebookDB';

export interface LatexExportAsset {
  filename: string; // e.g. "figuras/fig_1.png"
  data: Uint8Array;
}

export interface LatexBundleOptions {
  pythonOutputCache?: Record<string, CachedPythonBlockOutput>;
  livePythonOutputs?: Record<string, CellOutput[]>;
}

export interface LatexBundleResult {
  texContent: string;
  assets: LatexExportAsset[];
}

function escapeLatexText(text: string): string {
  return text
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([%$#_{}&])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function base64ToBytes(rawBase64: string): Uint8Array {
  const cleaned = rawBase64
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function utf8ToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * Converts Markdown prose (preserving inline `$...$` and display `$$...$$` math)
 * into clean LaTeX body paragraphs.
 */
function markdownProseToLatex(markdown: string): string {
  const segments = markdown.split(/(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) {
        if (seg.startsWith('$$') && seg.endsWith('$$')) {
          return `\\[\n${seg.slice(2, -2).trim()}\n\\]`;
        }
        return seg;
      }
      let out = escapeLatexText(seg);
      out = out.replace(/\*\*(.+?)\*\*/g, '\\textbf{$1}');
      out = out.replace(/\*(.+?)\*/g, '\\textit{$1}');
      out = out.replace(/`([^`]+)`/g, '\\texttt{$1}');
      return out;
    })
    .join('');
}

function tableToLatex(table: EvaluatedTable): string {
  const colSpec = table.alignments
    .map((a) => (a === 'center' ? 'c' : a === 'right' ? 'r' : 'l'))
    .join('');
  const effectiveSpec = colSpec || 'l'.repeat(Math.max(1, table.headers.length));

  const headerRow = table.headers
    .map((h) => `\\textbf{${escapeLatexText(h)}}`)
    .join(' & ');

  const bodyRows = table.rows.map((row) =>
    row
      .map((cell) => {
        if (cell.error) return '\\textit{Error}';
        const text = cell.value ? cell.value.formattedText : cell.rawText;
        return escapeLatexText(text);
      })
      .join(' & ')
  );

  return [
    '\\begin{table}[h]',
    '\\centering',
    `\\begin{tabular}{${effectiveSpec}}`,
    '\\toprule',
    `${headerRow} \\\\`,
    '\\midrule',
    ...bodyRows.map((r) => `${r} \\\\`),
    '\\bottomrule',
    '\\end{tabular}',
    table.name ? `\\caption{${escapeLatexText(table.name)}}` : '',
    '\\end{table}',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildFigureLatex(assetPath: string, caption: string): string {
  return [
    '\\begin{figure}[h]',
    '\\centering',
    `\\includegraphics[width=0.92\\linewidth]{${assetPath}}`,
    `\\caption{${escapeLatexText(caption)}}`,
    '\\end{figure}',
  ].join('\n');
}

/**
 * Exports an evaluated reactive document to a LaTeX bundle containing `.tex`
 * plus extracted figure assets (Python matplotlib PNGs and parametric SVGs).
 */
export function exportEvaluatedDocumentToLatexBundle(
  doc: EvaluatedDocument,
  documentTitle: string,
  options: LatexBundleOptions = {}
): LatexBundleResult {
  const cleanTitle = documentTitle.replace(/\.md$/i, '').trim() || 'Memoria Técnica';
  const bodyParts: string[] = [];
  const assets: LatexExportAsset[] = [];
  let figureIndex = 0;

  const pythonBlocks = doc.ast.blocks.filter(
    (b): b is CodeBlock => b.kind === 'code' && isPythonCodeLanguage(b.language)
  );
  const pyKeyMap = buildPythonBlockCacheKeys(pythonBlocks);

  for (const block of doc.ast.blocks) {
    if (block.kind === 'heading') {
      const cmd =
        block.level === 1
          ? 'section'
          : block.level === 2
            ? 'subsection'
            : block.level === 3
              ? 'subsubsection'
              : 'paragraph';
      bodyParts.push(`\\${cmd}{${escapeLatexText(block.title)}}`);
      continue;
    }

    if (block.kind === 'prose') {
      const interpolated = doc.interpolatedProse.get(block.id) ?? block.raw;
      bodyParts.push(markdownProseToLatex(interpolated));
      continue;
    }

    if (block.kind === 'table') {
      const evalTable = doc.tables.get(block.id);
      if (evalTable) {
        bodyParts.push(tableToLatex(evalTable));
      }
      continue;
    }

    if (block.kind === 'calc') {
      const evalCalc = doc.calcBlocks.get(block.id);
      if (!evalCalc) continue;
      const visibleEquations = evalCalc.lines.filter(
        (l) =>
          l.kind !== 'comment' &&
          l.kind !== 'unit_decl' &&
          l.kind !== 'decimals_decl' &&
          l.renderMode !== 'hidden' &&
          l.fullTex &&
          !l.error
      );
      if (visibleEquations.length === 0) continue;

      if (visibleEquations.length === 1 && visibleEquations[0]?.fullTex) {
        bodyParts.push(`\\[\n${visibleEquations[0].fullTex}\n\\]`);
      } else {
        const alignLines = visibleEquations
          .map((l) => `  ${(l.fullTex ?? '').replace(' = ', ' &= ')}`)
          .join(' \\\\\n');
        bodyParts.push(`\\begin{align*}\n${alignLines}\n\\end{align*}`);
      }
      continue;
    }

    if (block.kind === 'code') {
      if (block.language === 'svg') {
        const interpolatedSvg = doc.interpolatedCodeBlocks.get(block.id) ?? block.content;
        if (interpolatedSvg.includes('<svg')) {
          figureIndex += 1;
          const filename = `figuras/svg_${figureIndex}.svg`;
          assets.push({ filename, data: utf8ToBytes(interpolatedSvg) });
          bodyParts.push(
            `% Requiere compilar con --shell-escape y \\usepackage{svg}, o convertir ${filename} a PDF/PNG\n` +
              buildFigureLatex(filename, `Esquema vectorial ${figureIndex}`)
          );
        }
        continue;
      }

      if (isPythonCodeLanguage(block.language)) {
        const live = options.livePythonOutputs?.[block.id];
        const cacheKey = pyKeyMap.get(block.id);
        const cached = cacheKey ? options.pythonOutputCache?.[cacheKey]?.outputs : undefined;
        const outputs = live ?? cached ?? [];

        let emittedGraphic = false;
        for (const out of outputs) {
          if (out.output_type === 'display_data' || out.output_type === 'execute_result') {
            const png = out.data['image/png'];
            if (typeof png === 'string' && png.trim()) {
              figureIndex += 1;
              const filename = `figuras/python_${figureIndex}.png`;
              assets.push({ filename, data: base64ToBytes(png) });
              bodyParts.push(buildFigureLatex(filename, `Gráfico Python ${figureIndex}`));
              emittedGraphic = true;
            } else if (out.data['image/svg+xml']) {
              figureIndex += 1;
              const filename = `figuras/python_${figureIndex}.svg`;
              assets.push({
                filename,
                data: utf8ToBytes(normalizeMultiline(out.data['image/svg+xml'])),
              });
              bodyParts.push(buildFigureLatex(filename, `Gráfico SVG Python ${figureIndex}`));
              emittedGraphic = true;
            }
          }
        }

        if (!emittedGraphic) {
          bodyParts.push(`\\begin{verbatim}\n${block.content}\n\\end{verbatim}`);
        }
        continue;
      }

      if (block.language === 'mermaid' || block.language === 'plot') {
        bodyParts.push(`% Gráfico ${block.language} omitido en exportación .tex`);
      } else {
        bodyParts.push(`\\begin{verbatim}\n${block.content}\n\\end{verbatim}`);
      }
    }
  }

  const preamble = [
    '\\documentclass[11pt,a4paper]{article}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[spanish]{babel}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage{booktabs}',
    ...(assets.length > 0 ? ['\\usepackage{graphicx}'] : []),
    '\\usepackage[margin=2.2cm]{geometry}',
    '',
    `\\title{${escapeLatexText(cleanTitle)}}`,
    '\\date{\\today}',
    '',
    '\\begin{document}',
    '\\maketitle',
    '',
    bodyParts.join('\n\n'),
    '',
    '\\end{document}',
    '',
  ].join('\n');

  return { texContent: preamble, assets };
}

export function exportEvaluatedDocumentToLatex(
  doc: EvaluatedDocument,
  documentTitle: string
): string {
  return exportEvaluatedDocumentToLatexBundle(doc, documentTitle).texContent;
}

export function downloadReactiveLatex(
  path: string,
  doc: EvaluatedDocument,
  options?: LatexBundleOptions
): void {
  const baseName = (path.split('/').pop() || 'memoria').replace(/\.md$/i, '');
  const bundle = exportEvaluatedDocumentToLatexBundle(doc, baseName, options);

  // If figure assets exist, package `.tex` + `figuras/*` into a ready-to-compile `.zip`
  if (bundle.assets.length > 0) {
    const files: Record<string, Uint8Array> = {
      [`${baseName}.tex`]: utf8ToBytes(bundle.texContent),
    };
    for (const asset of bundle.assets) {
      files[asset.filename] = asset.data;
    }
    const zipped = zipSync(files, { level: 6 });
    const zipBytes = new Uint8Array(zipped.byteLength);
    zipBytes.set(zipped);
    const blob = new Blob([zipBytes], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${baseName}_latex.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  const blob = new Blob([bundle.texContent], { type: 'application/x-tex;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${baseName}.tex`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
