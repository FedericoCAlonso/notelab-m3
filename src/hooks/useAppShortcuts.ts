import { MutableRefObject, useCallback, useEffect, useMemo } from 'react';
import { CommandId, CommandRegistry, RegisteredCommand } from '../commands/CommandRegistry';
import { NotebookDocument } from '../types/nbformat';

interface UseAppShortcutsOptions {
  commandRegistry: CommandRegistry;
  activeDocKind: 'ipynb' | 'md';
  notebookRef: MutableRefObject<NotebookDocument>;
  activeCellIdRef: MutableRefObject<string | null>;
  editingCellIdRef: MutableRefObject<string | null>;
  isModalOpen: boolean;
  isTitleEditing: boolean;
  setActiveCellId: (id: string | null) => void;
  setEditingCellId: (id: string | null) => void;
  setShortcutsOpen: (updater: (prev: boolean) => boolean) => void;
  setSearchOpen: (updater: (prev: boolean) => boolean) => void;
  runCellById: (cellId: string) => void;
  handleInsertCellBelow: (
    afterCellId: string | null,
    type?: 'markdown' | 'code',
    enterEdit?: boolean
  ) => void;
  handleToggleCellType: (cellId: string) => void;
  handleToggleHideSource: (cellId: string) => void;
  handleForceSync: () => Promise<void>;
}

export function useAppShortcuts({
  commandRegistry,
  activeDocKind,
  notebookRef,
  activeCellIdRef,
  editingCellIdRef,
  isModalOpen,
  isTitleEditing,
  setActiveCellId,
  setEditingCellId,
  setShortcutsOpen,
  setSearchOpen,
  runCellById,
  handleInsertCellBelow,
  handleToggleCellType,
  handleToggleHideSource,
  handleForceSync,
}: UseAppShortcutsOptions) {
  const commandsList = useMemo<RegisteredCommand[]>(() => {
    return [
      {
        id: 'cell.enterEdit',
        label: 'Editar celda',
        description: 'Entrar en modo edición en la celda activa',
        shortcutDisplay: 'Enter',
        bindings: [{ key: 'Enter', whenMode: 'VIEWING' }],
        execute: () => {
          const targetId =
            activeCellIdRef.current ?? notebookRef.current.cells[0]?.id ?? null;
          if (targetId) {
            setActiveCellId(targetId);
            setEditingCellId(targetId);
          }
        },
      },
      {
        id: 'cell.runAndStay',
        label: 'Renderizar / Ejecutar celda',
        description: 'Renderiza Markdown o ejecuta Python y vuelve a lectura',
        shortcutDisplay: 'Ctrl + Enter',
        bindings: [{ key: 'Enter', ctrl: true, whenMode: 'ANY' }],
        execute: () => {
          const targetId = editingCellIdRef.current ?? activeCellIdRef.current;
          if (targetId) {
            runCellById(targetId);
          }
        },
      },
      {
        id: 'cell.runAndAdvance',
        label: 'Ejecutar y avanzar',
        description: 'Renderiza/ejecuta la celda y pasa (o crea) la siguiente',
        shortcutDisplay: 'Shift + Enter',
        bindings: [{ key: 'Enter', shift: true, whenMode: 'ANY' }],
        execute: () => {
          const targetId = editingCellIdRef.current ?? activeCellIdRef.current;
          if (!targetId) return;
          runCellById(targetId);
          const cells = notebookRef.current.cells;
          const idx = cells.findIndex((c) => c.id === targetId);
          const nextCell = idx >= 0 ? cells[idx + 1] : undefined;
          if (nextCell) {
            setActiveCellId(nextCell.id);
            setEditingCellId(null);
          } else {
            handleInsertCellBelow(targetId, undefined, true);
          }
        },
      },
      {
        id: 'cell.moveUp',
        label: 'Celda anterior',
        description: 'Navegar a la celda superior',
        shortcutDisplay: 'Alt + ↑ / ↑',
        bindings: [
          { key: 'ArrowUp', alt: true, whenMode: 'ANY' },
          { key: 'ArrowUp', whenMode: 'VIEWING' },
        ],
        execute: () => {
          const cells = notebookRef.current.cells;
          if (cells.length === 0) return;
          const idx = cells.findIndex((c) => c.id === activeCellIdRef.current);
          const prevIdx = idx > 0 ? idx - 1 : 0;
          const prevCell = cells[prevIdx];
          if (prevCell) {
            setEditingCellId(null);
            setActiveCellId(prevCell.id);
          }
        },
      },
      {
        id: 'cell.moveDown',
        label: 'Celda siguiente',
        description: 'Navegar a la celda inferior',
        shortcutDisplay: 'Alt + ↓ / ↓',
        bindings: [
          { key: 'ArrowDown', alt: true, whenMode: 'ANY' },
          { key: 'ArrowDown', whenMode: 'VIEWING' },
        ],
        execute: () => {
          const cells = notebookRef.current.cells;
          if (cells.length === 0) return;
          const idx = cells.findIndex((c) => c.id === activeCellIdRef.current);
          const nextIdx =
            idx >= 0 ? Math.min(cells.length - 1, idx + 1) : 0;
          const nextCell = cells[nextIdx];
          if (nextCell) {
            setEditingCellId(null);
            setActiveCellId(nextCell.id);
          }
        },
      },
      {
        id: 'cell.insertBelow',
        label: 'Nueva celda debajo',
        description: 'Inserta una nueva celda debajo de la activa',
        shortcutDisplay: 'Ctrl + B',
        bindings: [{ key: 'b', ctrl: true, whenMode: 'ANY' }],
        execute: () => {
          handleInsertCellBelow(
            editingCellIdRef.current ?? activeCellIdRef.current,
            undefined,
            true
          );
        },
      },
      {
        id: 'cell.toggleType',
        label: 'Alternar Markdown / Python',
        description: 'Cambia el tipo de la celda activa',
        shortcutDisplay: 'Ctrl + M',
        bindings: [{ key: 'm', ctrl: true, whenMode: 'ANY' }],
        execute: () => {
          const targetId = editingCellIdRef.current ?? activeCellIdRef.current;
          if (targetId) {
            handleToggleCellType(targetId);
          }
        },
      },
      {
        id: 'cell.toggleHideSource',
        label: 'Ocultar / mostrar código',
        description: 'Deja visible solo el resultado de la celda Python',
        shortcutDisplay: 'Ctrl + H',
        bindings: [{ key: 'h', ctrl: true, whenMode: 'ANY' }],
        execute: () => {
          const targetId = editingCellIdRef.current ?? activeCellIdRef.current;
          if (targetId) {
            handleToggleHideSource(targetId);
          }
        },
      },
      {
        id: 'notebook.forceSync',
        label: 'Sincronizar ahora',
        description: 'Fuerza guardado inmediato en Jupyter Server / GitHub',
        shortcutDisplay: 'Ctrl + S',
        bindings: [{ key: 's', ctrl: true, whenMode: 'ANY' }],
        execute: () => {
          void handleForceSync();
        },
      },
      {
        id: 'app.globalSearch',
        label: 'Búsqueda global offline',
        description: 'Busca texto en todos tus notebooks .ipynb y notas .md',
        shortcutDisplay: 'Ctrl + K',
        bindings: [{ key: 'k', ctrl: true, whenMode: 'ANY' }],
        execute: () => {
          setSearchOpen((prev) => !prev);
        },
      },
      {
        id: 'app.openShortcuts',
        label: 'Guía rápida y Termux',
        description: 'Abre o cierra el modal de atajos y ayuda',
        shortcutDisplay: 'Ctrl + /',
        bindings: [{ key: '/', ctrl: true, whenMode: 'ANY' }],
        execute: () => {
          setShortcutsOpen((prev) => !prev);
        },
      },
    ];
  }, [
    activeCellIdRef,
    editingCellIdRef,
    notebookRef,
    setActiveCellId,
    setEditingCellId,
    setShortcutsOpen,
    setSearchOpen,
    handleForceSync,
    handleInsertCellBelow,
    handleToggleCellType,
    handleToggleHideSource,
    runCellById,
  ]);

  useEffect(() => {
    commandRegistry.clear();
    commandRegistry.registerMany(commandsList);
  }, [commandRegistry, commandsList]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Allow Ctrl+K global search everywhere (both .ipynb and .md)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        setSearchOpen((prev) => !prev);
        return;
      }

      if (activeDocKind === 'md') {
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target?.closest('.cm-editor')) {
        return;
      }

      const tag = target?.tagName?.toLowerCase();
      const isTextInput =
        tag === 'input' || tag === 'textarea' || Boolean(target?.isContentEditable);

      const matched = commandRegistry.handleKeyEvent(e, {
        activeCellId: activeCellIdRef.current,
        activeCellState: editingCellIdRef.current ? 'EDITING' : 'VIEWING',
        isModalOpen,
        isTitleEditing,
        isTextInputFocused: isTextInput,
      });

      if (matched) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeDocKind,
    commandRegistry,
    activeCellIdRef,
    editingCellIdRef,
    isModalOpen,
    isTitleEditing,
    setSearchOpen,
  ]);

  const handleEditorShortcut = useCallback(
    (commandId: CommandId) => {
      commandRegistry.executeById(commandId, {
        activeCellId: activeCellIdRef.current,
        activeCellState: 'EDITING',
        isModalOpen,
        isTitleEditing,
        isTextInputFocused: false,
      });
    },
    [commandRegistry, activeCellIdRef, isModalOpen, isTitleEditing]
  );

  return {
    commandsList,
    handleEditorShortcut,
  };
}
