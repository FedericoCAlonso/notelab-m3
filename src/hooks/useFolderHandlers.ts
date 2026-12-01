import { MutableRefObject, useCallback, useMemo } from 'react';
import { DeleteNotebookScope } from '../components/NavigationDrawer';
import { ICloudSyncProvider, CloudRemoteItem } from '../services/cloud/CloudSyncProvider';
import { IJupyterGateway } from '../services/jupyter/JupyterGateway';
import {
  createFolderOp,
  deleteFolderOp,
  moveFolderOp,
  moveNotebookOp,
  renameFolderOp,
} from '../services/storage/folderOperations';
import {
  IndexedDBNotebookStorage,
  StoredFolderRecord,
  StoredNotebookRecord,
} from '../services/storage/NotebookDB';
import { collectKnownFolders } from '../services/storage/unifiedFiles';
import { SyncEngine } from '../services/sync/SyncEngine';
import { ConnectionSettings, JupyterContentItem, NotebookDocument } from '../types/nbformat';

interface UseFolderHandlersOptions {
  storage: IndexedDBNotebookStorage;
  gateway: IJupyterGateway;
  cloudProvider: ICloudSyncProvider;
  syncEngine: SyncEngine;
  localFolders: StoredFolderRecord[];
  localNotebooks: StoredNotebookRecord[];
  remoteItems: JupyterContentItem[];
  cloudItems: CloudRemoteItem[];
  discoveredFolders: string[];
  activeDirPath: string;
  settings: ConnectionSettings;
  currentPathRef: MutableRefObject<string>;
  dirtyBufferRef: MutableRefObject<{ path: string; notebook: NotebookDocument } | null>;
  setCurrentPath: (path: string) => void;
  setNotebook: (nb: NotebookDocument) => void;
  setHasUnsavedChanges: (val: boolean) => void;
  setActiveCellId: (id: string | null) => void;
  setEditingCellId: (id: string | null) => void;
  setSettings: (next: ConnectionSettings) => void;
  setDiscoveredFolders: (updater: (prev: string[]) => string[]) => void;
  recordDiscoveredFolders: (paths: string[]) => void;
  refreshLocalList: () => Promise<void>;
  refreshReactiveDocs: () => Promise<unknown>;
  browseDirectory: (dirPath?: string) => Promise<void>;
  collectKnownPaths: () => Promise<Set<string>>;
  showSnackbar: (text: string, tone?: 'neutral' | 'success' | 'error') => void;
}

export function useFolderHandlers({
  storage,
  gateway,
  cloudProvider,
  syncEngine,
  localFolders,
  localNotebooks,
  remoteItems,
  cloudItems,
  discoveredFolders,
  activeDirPath,
  settings,
  currentPathRef,
  dirtyBufferRef,
  setCurrentPath,
  setNotebook,
  setHasUnsavedChanges,
  setActiveCellId,
  setEditingCellId,
  setSettings,
  setDiscoveredFolders,
  recordDiscoveredFolders,
  refreshLocalList,
  refreshReactiveDocs,
  browseDirectory,
  collectKnownPaths,
  showSnackbar,
}: UseFolderHandlersOptions) {
  const folderOpsDeps = useMemo(
    () => ({ storage, gateway, cloudProvider, syncEngine }),
    [storage, gateway, cloudProvider, syncEngine]
  );

  const getKnownDirPaths = useCallback(
    () =>
      collectKnownFolders({
        localFolders,
        localNotebooks,
        remoteItems,
        cloudItems,
        extraFolderPaths: discoveredFolders,
      }),
    [localFolders, localNotebooks, remoteItems, cloudItems, discoveredFolders]
  );

  const handleCreateFolder = useCallback(
    async (name: string, parentDir: string) => {
      const res = await createFolderOp(folderOpsDeps, {
        parentDir,
        name,
        existingDirPaths: getKnownDirPaths(),
      });
      if (!res.ok) {
        showSnackbar(res.error ?? 'No se pudo crear la carpeta', 'error');
        return;
      }
      if (res.path) {
        recordDiscoveredFolders([res.path]);
      }
      await refreshLocalList();
      void browseDirectory(activeDirPath);
      showSnackbar(`Carpeta creada: ${res.path}`, 'success');
    },
    [
      folderOpsDeps,
      getKnownDirPaths,
      recordDiscoveredFolders,
      refreshLocalList,
      browseDirectory,
      activeDirPath,
      showSnackbar,
    ]
  );

  const handleRenameFolder = useCallback(
    async (oldPath: string, newName: string) => {
      const res = await renameFolderOp(folderOpsDeps, {
        oldPath,
        newName,
        currentNotebookPath: currentPathRef.current,
        activeDirPath,
        existingDirPaths: getKnownDirPaths(),
      });
      if (!res.ok) {
        showSnackbar(res.error ?? 'No se pudo renombrar la carpeta', 'error');
        return;
      }
      if (!res.changed) return;

      if (res.currentNotebookPath !== currentPathRef.current) {
        setCurrentPath(res.currentNotebookPath);
        const nextSettings = { ...settings, lastOpenedPath: res.currentNotebookPath };
        setSettings(nextSettings);
        await storage.saveSettings(nextSettings);
      }
      if (res.newPath) {
        setDiscoveredFolders((prev) =>
          prev.filter((d) => d !== res.oldPath && !d.startsWith(`${res.oldPath}/`))
        );
        recordDiscoveredFolders([res.newPath]);
      }
      await refreshLocalList();
      await refreshReactiveDocs();
      void browseDirectory(res.activeDirPath);
      showSnackbar(`Carpeta renombrada a ${res.newPath}`, 'success');
    },
    [
      folderOpsDeps,
      currentPathRef,
      activeDirPath,
      getKnownDirPaths,
      settings,
      storage,
      setCurrentPath,
      setSettings,
      setDiscoveredFolders,
      recordDiscoveredFolders,
      refreshLocalList,
      refreshReactiveDocs,
      browseDirectory,
      showSnackbar,
    ]
  );

  const handleMoveFolder = useCallback(
    async (oldPath: string, targetParentDir: string) => {
      const res = await moveFolderOp(folderOpsDeps, {
        oldPath,
        targetParentDir,
        currentNotebookPath: currentPathRef.current,
        activeDirPath,
        existingDirPaths: getKnownDirPaths(),
      });
      if (!res.ok) {
        showSnackbar(res.error ?? 'No se pudo mover la carpeta', 'error');
        return;
      }
      if (!res.changed) return;

      if (res.currentNotebookPath !== currentPathRef.current) {
        setCurrentPath(res.currentNotebookPath);
        const nextSettings = { ...settings, lastOpenedPath: res.currentNotebookPath };
        setSettings(nextSettings);
        await storage.saveSettings(nextSettings);
      }
      if (res.newPath) {
        setDiscoveredFolders((prev) =>
          prev.filter((d) => d !== res.oldPath && !d.startsWith(`${res.oldPath}/`))
        );
        recordDiscoveredFolders([res.newPath]);
      }
      await refreshLocalList();
      await refreshReactiveDocs();
      void browseDirectory(res.activeDirPath);
      showSnackbar(`Carpeta movida a ${res.newPath}`, 'success');
    },
    [
      folderOpsDeps,
      currentPathRef,
      activeDirPath,
      getKnownDirPaths,
      settings,
      storage,
      setCurrentPath,
      setSettings,
      setDiscoveredFolders,
      recordDiscoveredFolders,
      refreshLocalList,
      refreshReactiveDocs,
      browseDirectory,
      showSnackbar,
    ]
  );

  const handleMoveNotebook = useCallback(
    async (oldPath: string, targetDir: string) => {
      const known = await collectKnownPaths();
      const res = await moveNotebookOp(folderOpsDeps, {
        oldPath,
        targetDir,
        currentNotebookPath: currentPathRef.current,
        existingPaths: known,
      });
      if (!res.ok) {
        showSnackbar(res.error ?? 'No se pudo mover el apunte', 'error');
        return;
      }
      if (!res.changed) return;

      if (res.currentNotebookPath !== currentPathRef.current) {
        setCurrentPath(res.currentNotebookPath);
        const nextSettings = { ...settings, lastOpenedPath: res.currentNotebookPath };
        setSettings(nextSettings);
        await storage.saveSettings(nextSettings);
      }
      await refreshLocalList();
      void browseDirectory(activeDirPath);
      showSnackbar(`Apunte movido a ${res.newPath}`, 'success');
    },
    [
      collectKnownPaths,
      folderOpsDeps,
      currentPathRef,
      settings,
      storage,
      setCurrentPath,
      setSettings,
      refreshLocalList,
      browseDirectory,
      activeDirPath,
      showSnackbar,
    ]
  );

  const handleDeleteFolder = useCallback(
    async (dirPath: string, scope: DeleteNotebookScope) => {
      const res = await deleteFolderOp(folderOpsDeps, {
        dirPath,
        scope,
        currentNotebookPath: currentPathRef.current,
        activeDirPath,
      });
      if (!res.ok) {
        showSnackbar(res.error ?? 'No se pudo eliminar la carpeta', 'error');
        return;
      }

      if (res.switchedNotebook) {
        dirtyBufferRef.current = null;
        setCurrentPath(res.switchedNotebook.path);
        setNotebook(res.switchedNotebook.draftNotebook ?? res.switchedNotebook.notebook);
        setHasUnsavedChanges(Boolean(res.switchedNotebook.draftNotebook));
        setActiveCellId(
          (res.switchedNotebook.draftNotebook ?? res.switchedNotebook.notebook).cells[0]?.id ?? null
        );
        setEditingCellId(null);
        const nextSettings = { ...settings, lastOpenedPath: res.switchedNotebook.path };
        setSettings(nextSettings);
        await storage.saveSettings(nextSettings);
      }

      setDiscoveredFolders((prev) =>
        prev.filter((d) => d !== res.dirPath && !d.startsWith(`${res.dirPath}/`))
      );
      await refreshLocalList();
      await refreshReactiveDocs();
      void browseDirectory(res.activeDirPath);
      showSnackbar(
        scope === 'local_only'
          ? `Copia local de carpeta quitada: ${res.dirPath}`
          : `Carpeta eliminada: ${res.dirPath}`
      );
    },
    [
      folderOpsDeps,
      currentPathRef,
      dirtyBufferRef,
      activeDirPath,
      settings,
      storage,
      setCurrentPath,
      setNotebook,
      setHasUnsavedChanges,
      setActiveCellId,
      setEditingCellId,
      setSettings,
      setDiscoveredFolders,
      refreshLocalList,
      refreshReactiveDocs,
      browseDirectory,
      showSnackbar,
    ]
  );

  return {
    handleCreateFolder,
    handleRenameFolder,
    handleMoveFolder,
    handleMoveNotebook,
    handleDeleteFolder,
  };
}
