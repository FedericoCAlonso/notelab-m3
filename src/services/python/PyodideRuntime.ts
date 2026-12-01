import { KernelState } from '../../state/machines';
import { CellOutput } from '../../types/nbformat';
import { ExecuteCodeCallbacks, ExecutionResult } from '../jupyter/JupyterGateway';

export type PythonRuntimeMode = 'jupyter' | 'pyodide';

interface WorkerResponse {
  id?: string;
  type: 'ready' | 'status' | 'stream' | 'display_data' | 'execute_result' | 'error' | 'done';
  state?: KernelState;
  name?: 'stdout' | 'stderr';
  text?: string;
  data?: Record<string, unknown>;
  ename?: string;
  evalue?: string;
  traceback?: string[];
  executionCount?: number | null;
  hasError?: boolean;
}

const PYODIDE_CDN_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/';

/**
 * Generates an inline WebWorker script (loaded via Blob URL) that boots Pyodide
 * on demand from CDN, intercepts stdout/stderr, auto-loads numpy/matplotlib/pandas
 * from imports, and captures matplotlib figures as `image/png` base64 outputs.
 */
function buildPyodideWorkerSource(): string {
  return `
let pyodide = null;
let execCount = 0;

async function ensurePyodide() {
  if (pyodide) return pyodide;
  self.postMessage({ type: 'status', state: 'CONNECTING' });
  importScripts('${PYODIDE_CDN_URL}pyodide.js');
  pyodide = await loadPyodide({ indexURL: '${PYODIDE_CDN_URL}' });
  await pyodide.runPythonAsync(\`
import sys, io, base64

def _nl_capture_matplotlib():
    imgs = []
    if 'matplotlib.pyplot' in sys.modules:
        import matplotlib.pyplot as plt
        fignums = plt.get_fignums()
        for num in fignums:
            fig = plt.figure(num)
            buf = io.BytesIO()
            fig.savefig(buf, format='png', dpi=130, bbox_inches='tight')
            buf.seek(0)
            imgs.append(base64.b64encode(buf.read()).decode('ascii'))
        if fignums:
            plt.close('all')
    return imgs

def _nl_setup_matplotlib():
    try:
        import matplotlib
        matplotlib.use('Agg')
        import matplotlib.pyplot as plt
        plt.show = lambda *a, **kw: None
    except Exception:
        pass
\`);
  self.postMessage({ type: 'status', state: 'IDLE' });
  self.postMessage({ type: 'ready' });
  return pyodide;
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === 'init') {
    try {
      await ensurePyodide();
    } catch (err) {
      self.postMessage({
        type: 'status',
        state: 'DEAD',
      });
      self.postMessage({
        id: msg.id,
        type: 'done',
        hasError: true,
        ename: 'PyodideInitError',
        evalue: String(err && err.message ? err.message : err),
      });
    }
    return;
  }

  if (msg.type === 'execute') {
    const id = msg.id;
    const code = String(msg.code || '');
    const storeHistory = msg.storeHistory !== false;
    try {
      const py = await ensurePyodide();
      self.postMessage({ type: 'status', state: 'BUSY' });

      py.setStdout({
        batched: (text) => {
          self.postMessage({ id, type: 'stream', name: 'stdout', text: text + '\\n' });
        },
      });
      py.setStderr({
        batched: (text) => {
          self.postMessage({ id, type: 'stream', name: 'stderr', text: text + '\\n' });
        },
      });

      // Strip IPython line magics like %matplotlib inline cleanly
      const cleanedCode = code
        .split('\\n')
        .filter((line) => !line.trim().startsWith('%'))
        .join('\\n');

      try {
        await py.loadPackagesFromImports(cleanedCode);
      } catch (_pkgErr) {
        // Let Python raise ModuleNotFoundError naturally if unavailable
      }

      await py.runPythonAsync('_nl_setup_matplotlib()');

      if (storeHistory) {
        execCount += 1;
      }
      const currentCount = storeHistory ? execCount : null;

      const result = await py.runPythonAsync(cleanedCode);
      if (result !== undefined && result !== null) {
        let reprText = '';
        try {
          reprText = String(result);
        } catch (_e) {
          reprText = '';
        }
        if (typeof result.destroy === 'function') {
          try { result.destroy(); } catch (_e) {}
        }
        if (reprText) {
          self.postMessage({
            id,
            type: 'execute_result',
            executionCount: currentCount,
            data: { 'text/plain': reprText },
          });
        }
      }

      const imgsProxy = await py.runPythonAsync('_nl_capture_matplotlib()');
      const imgs = imgsProxy && typeof imgsProxy.toJs === 'function' ? imgsProxy.toJs() : [];
      if (imgsProxy && typeof imgsProxy.destroy === 'function') {
        try { imgsProxy.destroy(); } catch (_e) {}
      }
      for (const b64 of imgs) {
        self.postMessage({
          id,
          type: 'display_data',
          data: { 'image/png': b64 },
        });
      }

      self.postMessage({ type: 'status', state: 'IDLE' });
      self.postMessage({ id, type: 'done', executionCount: currentCount, hasError: false });
    } catch (err) {
      const fullMsg = String(err && err.message ? err.message : err);
      const lines = fullMsg.split('\\n').filter(Boolean);
      const lastLine = lines[lines.length - 1] || 'PythonError';
      const colonIdx = lastLine.indexOf(':');
      const ename = colonIdx > 0 ? lastLine.slice(0, colonIdx).trim() : 'PythonError';
      const evalue = colonIdx > 0 ? lastLine.slice(colonIdx + 1).trim() : lastLine;

      self.postMessage({
        id,
        type: 'error',
        ename,
        evalue,
        traceback: lines,
      });
      self.postMessage({ type: 'status', state: 'IDLE' });
      self.postMessage({ id, type: 'done', executionCount: null, hasError: true });
    }
  }
};
`;
}

export interface PyodideWorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: { data: WorkerResponse }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
}

export type WorkerFactory = () => PyodideWorkerLike;

function defaultWorkerFactory(): PyodideWorkerLike {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
    throw new Error('Web Workers no están disponibles en este entorno');
  }
  const blob = new Blob([buildPyodideWorkerSource()], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  return new Worker(url) as unknown as PyodideWorkerLike;
}

interface PendingJob {
  outputs: CellOutput[];
  executionCount: number | null;
  hasError: boolean;
  callbacks?: ExecuteCodeCallbacks;
  timeoutId: ReturnType<typeof setTimeout>;
  resolve: (res: ExecutionResult) => void;
  reject: (err: Error) => void;
}

/**
 * Local in-browser Python runtime powered by Pyodide (WebAssembly inside a WebWorker).
 * Provides zero-install Python execution (numpy, matplotlib, pandas, scipy) as an
 * optional alternative to a Termux/Jupyter server.
 */
export class PyodideRuntime {
  private worker: PyodideWorkerLike | null = null;
  private state: KernelState = 'DISCONNECTED';
  private listeners = new Set<(state: KernelState) => void>();
  private pending = new Map<string, PendingJob>();
  private jobCounter = 0;
  private readonly workerFactory: WorkerFactory;

  constructor(workerFactory: WorkerFactory = defaultWorkerFactory) {
    this.workerFactory = workerFactory;
  }

  getState(): KernelState {
    return this.state;
  }

  onStateChange(listener: (state: KernelState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitState(next: KernelState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  private ensureWorker(): PyodideWorkerLike {
    if (this.worker) return this.worker;
    const worker = this.workerFactory();
    worker.onmessage = (event) => this.handleWorkerMessage(event.data);
    worker.onerror = (event) => {
      this.rejectAll(event.message || 'Error en WebWorker de Pyodide');
      this.emitState('DEAD');
    };
    this.worker = worker;
    return worker;
  }

  async start(): Promise<void> {
    if (this.worker && (this.state === 'IDLE' || this.state === 'BUSY')) {
      return;
    }
    const worker = this.ensureWorker();
    this.emitState('CONNECTING');
    worker.postMessage({ type: 'init' });
  }

  async executeCode(code: string, callbacks?: ExecuteCodeCallbacks): Promise<ExecutionResult> {
    const worker = this.ensureWorker();
    const id = `pyodide-${++this.jobCounter}`;
    const timeoutMs = callbacks?.timeoutMs ?? 120000;

    return new Promise<ExecutionResult>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        const job = this.pending.get(id);
        if (job) {
          this.pending.delete(id);
          reject(new Error(`Tiempo de ejecución Pyodide excedido (${Math.round(timeoutMs / 1000)}s)`));
        }
      }, timeoutMs);

      this.pending.set(id, {
        outputs: [],
        executionCount: null,
        hasError: false,
        callbacks,
        timeoutId,
        resolve,
        reject,
      });

      worker.postMessage({
        type: 'execute',
        id,
        code,
        storeHistory: callbacks?.storeHistory ?? true,
      });
    });
  }

  async interrupt(): Promise<void> {
    // WebWorkers cannot send SIGINT without SharedArrayBuffer; restart cleanly to interrupt infinite loops
    this.restart();
  }

  restart(): void {
    this.shutdown();
    void this.start();
  }

  shutdown(): void {
    this.rejectAll('Kernel Pyodide detenido');
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.emitState('DISCONNECTED');
  }

  private rejectAll(reason: string): void {
    for (const [id, job] of this.pending.entries()) {
      clearTimeout(job.timeoutId);
      job.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  private handleWorkerMessage(msg: WorkerResponse): void {
    if (!msg) return;

    if (msg.type === 'status' && msg.state) {
      this.emitState(msg.state);
      return;
    }

    if (msg.type === 'ready') {
      this.emitState('IDLE');
      return;
    }

    if (!msg.id) return;
    const job = this.pending.get(msg.id);
    if (!job) return;

    if (msg.type === 'stream') {
      const name = msg.name === 'stderr' ? 'stderr' : 'stdout';
      const text = msg.text ?? '';
      const last = job.outputs[job.outputs.length - 1];
      if (last && last.output_type === 'stream' && last.name === name) {
        last.text = `${typeof last.text === 'string' ? last.text : last.text.join('')}${text}`;
      } else {
        job.outputs.push({ output_type: 'stream', name, text });
      }
      job.callbacks?.onOutput?.([...job.outputs], job.executionCount);
      return;
    }

    if (msg.type === 'execute_result' && msg.data) {
      job.executionCount = msg.executionCount ?? job.executionCount;
      job.outputs.push({
        output_type: 'execute_result',
        execution_count: job.executionCount,
        data: msg.data as CellOutput extends { data: infer D } ? D : never,
        metadata: {},
      });
      job.callbacks?.onOutput?.([...job.outputs], job.executionCount);
      return;
    }

    if (msg.type === 'display_data' && msg.data) {
      job.outputs.push({
        output_type: 'display_data',
        data: msg.data as CellOutput extends { data: infer D } ? D : never,
        metadata: {},
      });
      job.callbacks?.onOutput?.([...job.outputs], job.executionCount);
      return;
    }

    if (msg.type === 'error') {
      job.hasError = true;
      job.outputs.push({
        output_type: 'error',
        ename: msg.ename ?? 'PythonError',
        evalue: msg.evalue ?? '',
        traceback: msg.traceback ?? [],
      });
      job.callbacks?.onOutput?.([...job.outputs], job.executionCount);
      return;
    }

    if (msg.type === 'done') {
      clearTimeout(job.timeoutId);
      this.pending.delete(msg.id);
      if (msg.hasError && job.outputs.length === 0 && msg.evalue) {
        job.hasError = true;
        job.outputs.push({
          output_type: 'error',
          ename: msg.ename ?? 'PyodideError',
          evalue: msg.evalue,
          traceback: [msg.evalue],
        });
      }
      job.resolve({
        executionCount: msg.executionCount ?? job.executionCount,
        outputs: job.outputs,
        hasError: Boolean(msg.hasError || job.hasError),
      });
    }
  }
}
