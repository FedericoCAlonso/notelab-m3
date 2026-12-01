import { MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActiveStdinPrompt } from '../components/CellCard';
import { ReactivePythonExecutor } from '../components/reactive/ReactiveDocWorkspace';
import {
  JupyterHttpWebSocketGateway,
  KernelSpecInfo,
} from '../services/jupyter/JupyterGateway';
import { PackageExecutor } from '../services/python/packageManager';
import { PyodideRuntime, PythonRuntimeMode } from '../services/python/PyodideRuntime';
import {
  ExecutionQueueState,
  KernelState,
  clearExecutionQueue,
  createInitialExecutionQueueState,
  dequeueNextCellForExecution,
  enqueueCellForExecution,
  finishCellExecution,
  transitionKernelState,
} from '../state/machines';
import { NotebookDocument } from '../types/nbformat';

interface UseKernelSessionOptions {
  gateway: JupyterHttpWebSocketGateway;
  notebookRef: MutableRefObject<NotebookDocument>;
  editingCellIdRef: MutableRefObject<string | null>;
  setEditingCellId: (id: string | null) => void;
  updateNotebook: (updater: (prev: NotebookDocument) => NotebookDocument) => void;
  showSnackbar: (text: string, tone?: 'neutral' | 'success' | 'error') => void;
}

export function useKernelSession({
  gateway,
  notebookRef,
  editingCellIdRef,
  setEditingCellId,
  updateNotebook,
  showSnackbar,
}: UseKernelSessionOptions) {
  const pyodide = useMemo(() => new PyodideRuntime(), []);
  const [runtimeMode, setRuntimeMode] = useState<PythonRuntimeMode>('jupyter');
  const runtimeModeRef = useRef<PythonRuntimeMode>('jupyter');
  runtimeModeRef.current = runtimeMode;

  const [kernelState, setKernelState] = useState<KernelState>('DISCONNECTED');
  const [kernelSpecs, setKernelSpecs] = useState<KernelSpecInfo[]>([]);
  const [selectedKernelName, setSelectedKernelName] = useState<string>('python3');
  const kernelIdRef = useRef<string | null>(null);
  const selectedKernelNameRef = useRef<string>('python3');
  selectedKernelNameRef.current = selectedKernelName;

  const [executionState, setExecutionState] = useState<ExecutionQueueState>(
    createInitialExecutionQueueState
  );
  const [pendingStdin, setPendingStdin] = useState<ActiveStdinPrompt | null>(null);
  const isProcessingQueueRef = useRef(false);

  const executionStateRef = useRef(executionState);
  executionStateRef.current = executionState;
  const kernelStateRef = useRef(kernelState);
  kernelStateRef.current = kernelState;

  useEffect(() => {
    const unsubJupyter = gateway.onKernelStateChange((nextState) => {
      if (runtimeModeRef.current === 'jupyter') {
        setKernelState(nextState);
      }
    });
    const unsubPyodide = pyodide.onStateChange((nextState) => {
      if (runtimeModeRef.current === 'pyodide') {
        setKernelState(nextState);
      }
    });
    return () => {
      unsubJupyter();
      unsubPyodide();
      pyodide.shutdown();
    };
  }, [gateway, pyodide]);

  const resetJupyterKernelRef = useCallback(() => {
    kernelIdRef.current = null;
  }, []);

  const refreshKernelSpecs = useCallback(async (): Promise<string> => {
    if (!gateway.listKernelSpecs) {
      return notebookRef.current.metadata?.kernelspec?.name || selectedKernelNameRef.current;
    }
    try {
      const { defaultName, specs } = await gateway.listKernelSpecs();
      setKernelSpecs(specs);
      const nbSpec = notebookRef.current.metadata?.kernelspec?.name;
      const validNbSpec =
        nbSpec && specs.some((s) => s.name === nbSpec) ? nbSpec : undefined;
      const currentValid = specs.some((s) => s.name === selectedKernelNameRef.current)
        ? selectedKernelNameRef.current
        : undefined;
      const resolved = validNbSpec || currentValid || defaultName || 'python3';
      setSelectedKernelName(resolved);
      selectedKernelNameRef.current = resolved;
      return resolved;
    } catch {
      return notebookRef.current.metadata?.kernelspec?.name || selectedKernelNameRef.current;
    }
  }, [gateway, notebookRef]);

  const ensureKernelRunning = useCallback(
    async (overrideKernelName?: string): Promise<string> => {
      if (runtimeModeRef.current === 'pyodide') {
        await pyodide.start();
        return 'pyodide-local';
      }

      if (
        !overrideKernelName &&
        kernelIdRef.current &&
        (kernelStateRef.current === 'IDLE' || kernelStateRef.current === 'BUSY')
      ) {
        return kernelIdRef.current;
      }
      setKernelState((s) => transitionKernelState(s, { type: 'CONNECT' }));
      try {
        const targetName =
          overrideKernelName ||
          (await refreshKernelSpecs()) ||
          'python3';
        const info = await gateway.startKernel(targetName);
        kernelIdRef.current = info.id;
        setSelectedKernelName(targetName);
        setKernelState((s) => transitionKernelState(s, { type: 'CONNECTED' }));
        return info.id;
      } catch (error) {
        kernelIdRef.current = null;
        setKernelState('DISCONNECTED');
        throw error;
      }
    },
    [gateway, pyodide, refreshKernelSpecs]
  );

  const handleSwitchRuntimeMode = useCallback(
    async (nextMode: PythonRuntimeMode) => {
      if (nextMode === runtimeModeRef.current) return;
      setPendingStdin(null);
      setExecutionState((prev) => clearExecutionQueue(prev));
      runtimeModeRef.current = nextMode;
      setRuntimeMode(nextMode);

      if (nextMode === 'pyodide') {
        setKernelState(pyodide.getState());
        try {
          await pyodide.start();
          showSnackbar('Motor Pyodide (WASM en navegador) activado', 'success');
        } catch (error) {
          showSnackbar(
            error instanceof Error ? error.message : 'No se pudo iniciar Pyodide',
            'error'
          );
        }
      } else {
        setKernelState(kernelIdRef.current ? 'IDLE' : 'DISCONNECTED');
        showSnackbar('Motor Jupyter Server (Termux) seleccionado');
      }
    },
    [pyodide, showSnackbar]
  );

  const handleStartKernel = useCallback(async () => {
    try {
      await ensureKernelRunning();
      showSnackbar(
        runtimeModeRef.current === 'pyodide'
          ? 'Kernel Pyodide (WASM) iniciando en el navegador...'
          : 'Kernel Python iniciado en Termux',
        'success'
      );
    } catch (error) {
      showSnackbar(
        error instanceof Error ? error.message : 'No se pudo iniciar el kernel',
        'error'
      );
    }
  }, [ensureKernelRunning, showSnackbar]);

  const handleInterruptKernel = useCallback(async () => {
    setPendingStdin(null);
    if (runtimeModeRef.current === 'pyodide') {
      await pyodide.interrupt();
      showSnackbar('Ejecución Pyodide interrumpida (kernel reiniciado)');
      return;
    }
    if (!kernelIdRef.current) return;
    try {
      await gateway.interruptKernel(kernelIdRef.current);
      showSnackbar('Ejecución interrumpida');
    } catch {
      showSnackbar('Error al interrumpir kernel', 'error');
    }
  }, [gateway, pyodide, showSnackbar]);

  const handleRestartKernel = useCallback(async () => {
    setPendingStdin(null);
    setExecutionState((prev) => clearExecutionQueue(prev));
    if (runtimeModeRef.current === 'pyodide') {
      pyodide.restart();
      showSnackbar('Kernel Pyodide reiniciado');
      return;
    }
    if (!kernelIdRef.current) {
      await handleStartKernel();
      return;
    }
    try {
      const info = await gateway.restartKernel(kernelIdRef.current);
      kernelIdRef.current = info.id;
      showSnackbar('Kernel reiniciado');
    } catch {
      showSnackbar('Error al reiniciar kernel', 'error');
    }
  }, [gateway, pyodide, handleStartKernel, showSnackbar]);

  const handleShutdownKernel = useCallback(async () => {
    setPendingStdin(null);
    setExecutionState((prev) => clearExecutionQueue(prev));
    if (runtimeModeRef.current === 'pyodide') {
      pyodide.shutdown();
      showSnackbar('Kernel Pyodide apagado');
      return;
    }
    if (!kernelIdRef.current) return;
    const id = kernelIdRef.current;
    kernelIdRef.current = null;
    try {
      await gateway.shutdownKernel(id);
      showSnackbar('Kernel apagado');
    } catch {
      setKernelState('DISCONNECTED');
    }
  }, [gateway, pyodide, showSnackbar]);

  const handleSelectKernelSpec = useCallback(
    async (specName: string) => {
      if (runtimeModeRef.current !== 'jupyter') {
        runtimeModeRef.current = 'jupyter';
        setRuntimeMode('jupyter');
      }
      const spec = kernelSpecs.find((s) => s.name === specName);
      setSelectedKernelName(specName);
      selectedKernelNameRef.current = specName;

      updateNotebook((prev) => ({
        ...prev,
        metadata: {
          ...prev.metadata,
          kernelspec: {
            name: specName,
            display_name: spec?.displayName || specName,
            language: spec?.language || 'python',
          },
        },
      }));

      if (kernelIdRef.current) {
        const oldId = kernelIdRef.current;
        kernelIdRef.current = null;
        setExecutionState((prev) => clearExecutionQueue(prev));
        try {
          await gateway.shutdownKernel(oldId);
        } catch {
          // ignore if already gone
        }
      }

      try {
        await ensureKernelRunning(specName);
        showSnackbar(`Kernel cambiado a ${spec?.displayName || specName}`, 'success');
      } catch (error) {
        showSnackbar(
          error instanceof Error ? error.message : 'No se pudo iniciar el kernel seleccionado',
          'error'
        );
      }
    },
    [kernelSpecs, updateNotebook, gateway, ensureKernelRunning, showSnackbar]
  );

  const processExecutionQueue = useCallback(async () => {
    if (isProcessingQueueRef.current) return;
    isProcessingQueueRef.current = true;

    try {
      while (true) {
        const { nextState, cellId } = dequeueNextCellForExecution(
          executionStateRef.current
        );
        if (!cellId) break;

        executionStateRef.current = nextState;
        setExecutionState(nextState);

        const targetCell = notebookRef.current.cells.find((c) => c.id === cellId);
        if (!targetCell || targetCell.cell_type !== 'code') {
          const doneState = finishCellExecution(
            executionStateRef.current,
            cellId,
            false
          );
          executionStateRef.current = doneState;
          setExecutionState(doneState);
          continue;
        }

        updateNotebook((prev) => ({
          ...prev,
          cells: prev.cells.map((c) =>
            c.id === cellId && c.cell_type === 'code'
              ? { ...c, outputs: [], execution_count: null }
              : c
          ),
        }));

        let hasError = false;
        try {
          const onOutput = (partialOutputs: typeof targetCell.outputs, execCount: number | null) => {
            updateNotebook((prev) => ({
              ...prev,
              cells: prev.cells.map((c) =>
                c.id === cellId && c.cell_type === 'code'
                  ? {
                      ...c,
                      outputs: partialOutputs,
                      execution_count: execCount ?? c.execution_count,
                    }
                  : c
              ),
            }));
          };

          const result =
            runtimeModeRef.current === 'pyodide'
              ? await pyodide.executeCode(targetCell.source, { onOutput })
              : await (async () => {
                  const kernelId = await ensureKernelRunning();
                  return gateway.executeCode(kernelId, targetCell.source, {
                    onOutput,
                    onInputRequest: (req) => {
                      setPendingStdin({
                        cellId,
                        prompt: req.prompt,
                        password: req.password,
                        submit: (value) => {
                          setPendingStdin(null);
                          req.submit(value);
                        },
                        cancel: () => {
                          setPendingStdin(null);
                          req.cancel();
                        },
                      });
                    },
                  });
                })();

          setPendingStdin((prev) => (prev?.cellId === cellId ? null : prev));
          hasError = result.hasError;
          updateNotebook((prev) => ({
            ...prev,
            cells: prev.cells.map((c) =>
              c.id === cellId && c.cell_type === 'code'
                ? {
                    ...c,
                    outputs: result.outputs,
                    execution_count: result.executionCount,
                  }
                : c
            ),
          }));
        } catch (error) {
          setPendingStdin((prev) => (prev?.cellId === cellId ? null : prev));
          hasError = true;
          const errMsg =
            error instanceof Error ? error.message : 'Error de ejecución en kernel';
          updateNotebook((prev) => ({
            ...prev,
            cells: prev.cells.map((c) =>
              c.id === cellId && c.cell_type === 'code'
                ? {
                    ...c,
                    outputs: [
                      {
                        output_type: 'error',
                        ename: 'KernelConnectionError',
                        evalue: errMsg,
                        traceback: [errMsg],
                      },
                    ],
                  }
                : c
            ),
          }));
          showSnackbar(errMsg, 'error');
        }

        const finished = finishCellExecution(
          executionStateRef.current,
          cellId,
          hasError
        );
        executionStateRef.current = finished;
        setExecutionState(finished);
      }
    } finally {
      isProcessingQueueRef.current = false;
    }
  }, [ensureKernelRunning, gateway, notebookRef, pyodide, showSnackbar, updateNotebook]);

  const runCellById = useCallback(
    (cellId: string) => {
      const cell = notebookRef.current.cells.find((c) => c.id === cellId);
      if (!cell) return;

      if (editingCellIdRef.current === cellId) {
        setEditingCellId(null);
        editingCellIdRef.current = null;
      }

      if (cell.cell_type === 'code') {
        const queued = enqueueCellForExecution(executionStateRef.current, cellId);
        executionStateRef.current = queued;
        setExecutionState(queued);
        void processExecutionQueue();
      }
    },
    [editingCellIdRef, notebookRef, processExecutionQueue, setEditingCellId]
  );

  const packageExecutor = useCallback<PackageExecutor>(
    async (code, options) => {
      if (runtimeModeRef.current === 'pyodide') {
        return pyodide.executeCode(code, {
          onOutput: (outputs) => options?.onOutput?.(outputs),
          timeoutMs: options?.timeoutMs,
          storeHistory: false,
        });
      }
      const kernelId = await ensureKernelRunning();
      return gateway.executeCode(kernelId, code, {
        onOutput: (outputs) => options?.onOutput?.(outputs),
        timeoutMs: options?.timeoutMs,
        storeHistory: false,
      });
    },
    [ensureKernelRunning, gateway, pyodide]
  );

  const executeReactivePython = useCallback<ReactivePythonExecutor>(
    async (code, preamble, onOutput) => {
      if (runtimeModeRef.current === 'pyodide') {
        if (preamble.trim()) {
          await pyodide.executeCode(preamble, { storeHistory: false });
        }
        const res = await pyodide.executeCode(code, {
          onOutput: (outputs) => onOutput(outputs),
          storeHistory: false,
        });
        return {
          outputs: res.outputs,
          hasError: res.hasError,
        };
      }
      const kernelId = await ensureKernelRunning();
      if (preamble.trim()) {
        await gateway.executeCode(kernelId, preamble, {
          storeHistory: false,
        });
      }
      const res = await gateway.executeCode(kernelId, code, {
        onOutput: (outputs) => onOutput(outputs),
        storeHistory: false,
      });
      return {
        outputs: res.outputs,
        hasError: res.hasError,
      };
    },
    [ensureKernelRunning, gateway, pyodide]
  );

  return {
    runtimeMode,
    kernelState,
    setKernelState,
    kernelSpecs,
    selectedKernelName,
    executionState,
    setExecutionState,
    pendingStdin,
    resetJupyterKernelRef,
    refreshKernelSpecs,
    ensureKernelRunning,
    handleSwitchRuntimeMode,
    handleStartKernel,
    handleInterruptKernel,
    handleRestartKernel,
    handleShutdownKernel,
    handleSelectKernelSpec,
    runCellById,
    packageExecutor,
    executeReactivePython,
  };
}
