import { describe, expect, it } from 'vitest';
import { evaluateReactiveDocument } from '../engine/evaluator/evaluateDocument';
import { buildPythonBlockCacheKeys, isPythonCodeLanguage } from '../engine/python/reactivePythonBridge';
import { CodeBlock } from '../engine/parser/types';
import { PyodideRuntime, PyodideWorkerLike } from '../services/python/PyodideRuntime';
import { exportEvaluatedDocumentToLatexBundle } from '../services/reactive/latexExport';
import { searchLocalDocuments } from '../services/search/localSearchIndex';
import { StoredNotebookRecord, StoredReactiveDocRecord } from '../services/storage/NotebookDB';
import { createCodeCell, createMarkdownCell } from '../types/nbformat';

describe('Phase 4 — Offline Full-Text Search, Enriched LaTeX Bundle & Pyodide Runtime', () => {
  it('searches across .ipynb cells and .md reactive docs accent-insensitively', () => {
    const notebooks: StoredNotebookRecord[] = [
      {
        path: 'fisica/Oscilaciones.ipynb',
        notebook: {
          nbformat: 4,
          nbformat_minor: 5,
          metadata: {},
          cells: [
            createMarkdownCell('# Oscilación armónica amortiguada'),
            createCodeCell('omega = 2 * pi * f  # frecuencia angular'),
          ],
        },
        updatedAt: Date.now(),
        syncedAt: null,
        pendingSync: false,
        isLocalOnly: true,
        serverLastModified: null,
      },
    ];

    const reactiveDocs: StoredReactiveDocRecord[] = [
      {
        path: 'memoria-electrica.md',
        content: '# Cálculo de Tensión\n\nLa caída de tensión en el cable es menor al 3%.\n',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ];

    // Accent-insensitive search for "oscilacion armonica"
    const hitsNb = searchLocalDocuments('oscilacion armonica', notebooks, reactiveDocs);
    expect(hitsNb.length).toBeGreaterThanOrEqual(1);
    expect(hitsNb[0]?.docKind).toBe('ipynb');
    expect(hitsNb[0]?.path).toBe('fisica/Oscilaciones.ipynb');
    expect(hitsNb[0]?.cellId).toBeDefined();

    // Accent-insensitive search for "caida tension"
    const hitsMd = searchLocalDocuments('caida tension', notebooks, reactiveDocs);
    expect(hitsMd.length).toBeGreaterThanOrEqual(1);
    expect(hitsMd[0]?.docKind).toBe('md');
    expect(hitsMd[0]?.path).toBe('memoria-electrica.md');
    expect(hitsMd[0]?.line).toBe(3);
  });

  it('exports evaluated reactive docs to a LaTeX bundle including parametric SVGs and cached Python PNGs', () => {
    const md = `# Informe de Ensayo

\`\`\`calc
V = 220 V
\`\`\`

\`\`\`svg
<svg viewBox="0 0 100 40"><text x="10" y="20">{{V}}</text></svg>
\`\`\`

\`\`\`python id=grafico_tension
print("plot")
\`\`\`
`;

    const evaluated = evaluateReactiveDocument(md);
    const pyBlocks = evaluated.ast.blocks.filter(
      (b): b is CodeBlock => b.kind === 'code' && isPythonCodeLanguage(b.language)
    );
    const keyMap = buildPythonBlockCacheKeys(pyBlocks);
    const cacheKey = keyMap.get(pyBlocks[0]!.id)!;

    // Tiny valid 1x1 PNG base64
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const bundle = exportEvaluatedDocumentToLatexBundle(evaluated, 'informe.md', {
      pythonOutputCache: {
        [cacheKey]: {
          outputs: [
            {
              output_type: 'display_data',
              data: { 'image/png': tinyPngBase64 },
              metadata: {},
            },
          ],
          hasError: false,
          lastBridgeHash: 'h1',
          lastRunCode: pyBlocks[0]!.content,
          updatedAt: Date.now(),
        },
      },
    });

    expect(bundle.texContent).toContain('\\usepackage{graphicx}');
    expect(bundle.texContent).toContain('\\includegraphics[width=0.92\\linewidth]{figuras/svg_1.svg}');
    expect(bundle.texContent).toContain('\\includegraphics[width=0.92\\linewidth]{figuras/python_2.png}');
    expect(bundle.assets).toHaveLength(2);
    expect(bundle.assets[0]?.filename).toBe('figuras/svg_1.svg');
    expect(new TextDecoder().decode(bundle.assets[0]!.data)).toContain('220 V');
    expect(bundle.assets[1]?.filename).toBe('figuras/python_2.png');
    expect(bundle.assets[1]!.data.byteLength).toBeGreaterThan(20);
  });

  it('executes Python code through PyodideRuntime worker lifecycle with stdout and PNG plots', async () => {
    let fakeWorker: PyodideWorkerLike | null = null;
    const runtime = new PyodideRuntime(() => {
      const worker: PyodideWorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: () => {},
        postMessage: (msg: unknown) => {
          const payload = msg as { type: string; id?: string; code?: string };
          if (payload.type === 'init') {
            queueMicrotask(() => {
              worker.onmessage?.({ data: { type: 'status', state: 'IDLE' } });
              worker.onmessage?.({ data: { type: 'ready' } });
            });
          } else if (payload.type === 'execute' && payload.id) {
            queueMicrotask(() => {
              worker.onmessage?.({ data: { type: 'status', state: 'BUSY' } });
              worker.onmessage?.({
                data: { id: payload.id, type: 'stream', name: 'stdout', text: 'Hola WASM\n' },
              });
              worker.onmessage?.({
                data: {
                  id: payload.id,
                  type: 'display_data',
                  data: { 'image/png': 'ZmFrZS1wbmc=' },
                },
              });
              worker.onmessage?.({ data: { type: 'status', state: 'IDLE' } });
              worker.onmessage?.({
                data: { id: payload.id, type: 'done', executionCount: 1, hasError: false },
              });
            });
          }
        },
      };
      fakeWorker = worker;
      return worker;
    });

    const states: string[] = [];
    runtime.onStateChange((s) => states.push(s));

    await runtime.start();
    const res = await runtime.executeCode('print("Hola WASM")');

    expect(fakeWorker).not.toBeNull();
    expect(res.hasError).toBe(false);
    expect(res.executionCount).toBe(1);
    expect(res.outputs).toHaveLength(2);
    expect(res.outputs[0]).toMatchObject({ output_type: 'stream', name: 'stdout', text: 'Hola WASM\n' });
    expect(res.outputs[1]).toMatchObject({ output_type: 'display_data' });
    expect(states).toContain('IDLE');

    runtime.shutdown();
    expect(runtime.getState()).toBe('DISCONNECTED');
  });
});
