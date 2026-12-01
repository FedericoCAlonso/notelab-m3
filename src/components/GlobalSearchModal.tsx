import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, FileCode2, Search, X } from 'lucide-react';
import { StoredNotebookRecord, StoredReactiveDocRecord } from '../services/storage/NotebookDB';
import { SearchHit, searchLocalDocuments } from '../services/search/localSearchIndex';

interface GlobalSearchModalProps {
  open: boolean;
  localNotebooks: StoredNotebookRecord[];
  reactiveDocs: StoredReactiveDocRecord[];
  onClose: () => void;
  onSelectHit: (hit: SearchHit) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  localNotebooks,
  reactiveDocs,
  onClose,
  onSelectHit,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [open]);

  const hits = useMemo(
    () => searchLocalDocuments(query, localNotebooks, reactiveDocs, 35),
    [query, localNotebooks, reactiveDocs]
  );

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((prev) => Math.min(Math.max(0, hits.length - 1), prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter' && hits[selectedIdx]) {
      e.preventDefault();
      onSelectHit(hits[selectedIdx]!);
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-10 sm:pt-16 px-3">
      <div className="fixed inset-0 bg-scrim" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Búsqueda global offline"
        className="relative z-10 w-full max-w-xl bg-surface-container-high text-on-surface rounded-3xl shadow-2xl border border-outline-variant/60 overflow-hidden flex flex-col max-h-[78vh]"
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-outline-variant/60">
          <Search className="w-5 h-5 text-primary shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar en notebooks .ipynb y notas reactivas .md..."
            className="flex-1 bg-transparent text-sm text-on-surface placeholder:text-on-surface-variant/70 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar búsqueda"
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-container-highest"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {!query.trim() ? (
            <div className="px-3 py-6 text-center text-xs text-on-surface-variant space-y-1">
              <p>Búsqueda instantánea 100% offline en IndexedDB.</p>
              <p className="opacity-75">
                Indexando {localNotebooks.length} notebook(s) y {reactiveDocs.length} nota(s) reactivas.
              </p>
            </div>
          ) : hits.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-on-surface-variant">
              Sin resultados para &ldquo;{query}&rdquo;.
            </div>
          ) : (
            hits.map((hit, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={hit.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    onSelectHit(hit);
                    onClose();
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-2xl transition-colors flex items-start gap-2.5 ${
                    active
                      ? 'bg-primary-container/70 text-on-primary-container'
                      : 'hover:bg-surface-container'
                  }`}
                >
                  <span className="mt-0.5 shrink-0">
                    {hit.docKind === 'md' ? (
                      <Calculator className="w-4 h-4 text-primary" />
                    ) : (
                      <FileCode2 className="w-4 h-4 text-secondary" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium truncate">{hit.title}</span>
                      <span className="text-[11px] opacity-75 shrink-0">{hit.locationLabel}</span>
                    </div>
                    <p className="text-xs opacity-85 truncate font-mono mt-0.5">{hit.snippet}</p>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-outline-variant/50 text-[11px] text-on-surface-variant flex items-center justify-between">
          <span>↑/↓ navegar · Enter abrir</span>
          <span className="font-mono">Ctrl + K</span>
        </div>
      </div>
    </div>
  );
};
