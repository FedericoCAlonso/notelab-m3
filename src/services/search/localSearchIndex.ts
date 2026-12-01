import { StoredNotebookRecord, StoredReactiveDocRecord } from '../storage/NotebookDB';

export interface SearchHit {
  id: string;
  docKind: 'ipynb' | 'md';
  path: string;
  title: string;
  locationLabel: string;
  snippet: string;
  cellId?: string;
  line?: number;
  score: number;
}

function normalizeForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function buildSnippet(raw: string, matchStart: number, matchLen: number): string {
  const flat = raw.replace(/\s+/g, ' ').trim();
  if (flat.length <= 130) return flat;
  const start = Math.max(0, matchStart - 45);
  const end = Math.min(flat.length, matchStart + matchLen + 75);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < flat.length ? '…' : '';
  return `${prefix}${flat.slice(start, end)}${suffix}`;
}

function getTitleFromPath(path: string): string {
  const base = path.split('/').pop() || path;
  return base.replace(/\.(ipynb|md)$/i, '');
}

/**
 * Performs accent-insensitive offline full-text search across all cached
 * Jupyter notebooks (`.ipynb`) and Reactive Markdown documents (`.md`).
 */
export function searchLocalDocuments(
  query: string,
  notebooks: ReadonlyArray<StoredNotebookRecord>,
  reactiveDocs: ReadonlyArray<StoredReactiveDocRecord>,
  maxResults = 40
): SearchHit[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const tokens = normalizeForSearch(trimmed).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const hits: SearchHit[] = [];

  for (const nbRec of notebooks) {
    const doc = nbRec.draftNotebook ?? nbRec.notebook;
    const title = getTitleFromPath(nbRec.path);
    const normTitle = normalizeForSearch(`${nbRec.path} ${title}`);

    if (tokens.every((t) => normTitle.includes(t))) {
      hits.push({
        id: `nb-title:${nbRec.path}`,
        docKind: 'ipynb',
        path: nbRec.path,
        title,
        locationLabel: 'Título de notebook',
        snippet: nbRec.path,
        cellId: doc.cells[0]?.id,
        score: 100,
      });
    }

    doc.cells.forEach((cell, idx) => {
      const source = typeof cell.source === 'string' ? cell.source : '';
      if (!source.trim()) return;
      const norm = normalizeForSearch(source);
      if (!tokens.every((t) => norm.includes(t))) return;

      const firstIdx = norm.indexOf(tokens[0]!);
      const score = cell.cell_type === 'markdown' ? 60 : 50;
      hits.push({
        id: `nb-cell:${nbRec.path}:${cell.id}`,
        docKind: 'ipynb',
        path: nbRec.path,
        title,
        locationLabel:
          cell.cell_type === 'code' ? `Celda Python #${idx + 1}` : `Celda Markdown #${idx + 1}`,
        snippet: buildSnippet(source, Math.max(0, firstIdx), tokens[0]!.length),
        cellId: cell.id,
        score,
      });
    });
  }

  for (const rdoc of reactiveDocs) {
    const title = getTitleFromPath(rdoc.path);
    const normTitle = normalizeForSearch(`${rdoc.path} ${title}`);

    if (tokens.every((t) => normTitle.includes(t))) {
      hits.push({
        id: `md-title:${rdoc.path}`,
        docKind: 'md',
        path: rdoc.path,
        title,
        locationLabel: 'Título de nota reactiva',
        snippet: rdoc.path,
        line: 1,
        score: 100,
      });
    }

    const lines = rdoc.content.split(/\r?\n/);
    let currentHeading = title;
    let docMatchCount = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const lineText = lines[i] ?? '';
      const headingMatch = lineText.match(/^#{1,6}\s+(.+)$/);
      if (headingMatch?.[1]) {
        currentHeading = headingMatch[1].trim();
      }
      if (!lineText.trim()) continue;
      const normLine = normalizeForSearch(lineText);
      if (!tokens.every((t) => normLine.includes(t))) continue;

      const firstIdx = normLine.indexOf(tokens[0]!);
      hits.push({
        id: `md-line:${rdoc.path}:${i + 1}`,
        docKind: 'md',
        path: rdoc.path,
        title,
        locationLabel: `${currentHeading} · línea ${i + 1}`,
        snippet: buildSnippet(lineText, Math.max(0, firstIdx), tokens[0]!.length),
        line: i + 1,
        score: headingMatch ? 80 : 55,
      });

      docMatchCount += 1;
      if (docMatchCount >= 5) break;
    }
  }

  hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return hits.slice(0, maxResults);
}
