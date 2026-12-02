import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Layers, PanelTop } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import type { Theme } from '../types/type';
import { createPreviewRenderer } from '../utils/preview';
import { sanitizePreview } from '../utils/sanitizePreview';
import { syncStorageKey } from '../storage/syncStorageKeys';
import highlightCss from 'highlight.js/styles/github-dark.css?inline';
import mathCss from 'katex/dist/katex.min.css?inline';

const COLUMN_KEY = syncStorageKey('compare-columns');
const MAX_COLUMNS = 6;
const columnMarks = [0, 1, 2, 3, 4, 5, 6];

function readColumnPreference() {
  try {
    const value = Number(localStorage.getItem(COLUMN_KEY));
    return Number.isInteger(value) && value >= 0 && value <= MAX_COLUMNS ? value : 0;
  } catch {
    return 0;
  }
}

const baseCss = `
  *, *::before, *::after { box-sizing: border-box; }
  #markmuse { display: flow-root; padding: 0 1rem; overflow-wrap: anywhere; }
  #markmuse :where(h1, h2, h3, h4, h5, h6, p, pre, blockquote, ul, ol, figure) { margin: 0; }
  #markmuse :where(h1, h2, h3, h4, h5, h6) { font-size: inherit; font-weight: inherit; }
  #markmuse :where(ul, ol) { list-style: none; padding: 0; }
  #markmuse :where(img, svg, video) { max-width: 100%; }
  #markmuse :where(img, video) { height: auto; }
  #markmuse :where(pre) { overflow-x: auto; }
`;

function ThemeCard({ theme, markup }: { theme: Theme; markup: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // Match #markmuse exactly without sharing custom CSS or IDs between cards.
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    const sheet = document.createElement('style');
    sheet.textContent = baseCss + highlightCss + mathCss + '\n' + theme.css;
    const page = document.createElement('div');
    page.id = 'markmuse';
    const fragment = sanitizePreview(markup);
    for (const link of fragment.querySelectorAll('a')) link.tabIndex = -1;
    page.append(fragment);
    root.replaceChildren(sheet, page);
  }, [markup, theme.css]);

  return (
    <article className="flex max-h-[min(64dvh,42rem)] min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <h2 className="flex min-h-10 shrink-0 items-center gap-2 border-b border-slate-100 px-3.5 text-sm font-medium text-slate-700">
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-400" />
        {theme.name}
      </h2>
      <div
        ref={hostRef}
        role="region"
        aria-label={theme.name + '预览'}
        tabIndex={0}
        onClick={event => event.preventDefault()}
        onAuxClick={event => event.preventDefault()}
        className="min-h-0 overflow-auto [contain:layout_paint] focus-visible:outline-blue-500"
      />
    </article>
  );
}

interface Props {
  filePath: string | null;
  content: string;
  selectedIds: string[] | null;
  onSelectionChange: (ids: string[]) => void;
}

export default function ThemeComparePanel({ filePath, content, selectedIds, onSelectionChange }: Props) {
  const { themes, currentTheme } = useTheme();
  const [columns, setColumns] = useState(readColumnPreference);
  const sliderId = useId();
  const themePicker = useRef<HTMLDetailsElement>(null);
  const columnLabel = columns === 0 ? '自动' : columns + ' 列';
  // At narrow widths the chosen count is an upper bound.
  const minCardWidth = columns === 0 ? '18rem' : columns === 1 ? '100%' :
    `max(16rem, calc(${100 / columns}% - ${(columns - 1) / columns}rem - 0.01px))`;
  const gridColumns = `repeat(auto-fill, minmax(min(100%, ${minCardWidth}), 1fr))`;

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const picker = themePicker.current;
      if (picker?.open && event.target instanceof Node && !picker.contains(event.target)) picker.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      const picker = themePicker.current;
      if (event.key !== 'Escape' || !picker?.open) return;
      picker.open = false;
      picker.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  const changeColumns = (value: number) => {
    setColumns(value);
    try { localStorage.setItem(COLUMN_KEY, String(value)); } catch { /* Session state still works. */ }
  };
  const renderer = useMemo(createPreviewRenderer, []);
  const markup = useMemo(() => filePath ? renderer.render(content) : '', [renderer, filePath, content]);
  const fallback = themes.find(theme => theme.id !== currentTheme.id);
  const selected = selectedIds ?? [currentTheme.id, ...(fallback ? [fallback.id] : [])];
  const shown = themes.filter(theme => selected.includes(theme.id));

  return (
    <section id="theme-comparison" aria-label="主题比对" className="flex h-full min-h-0 flex-col bg-slate-50">
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-slate-200 bg-white px-3 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 className="shrink-0 text-sm font-semibold text-slate-900">主题比对</h1>
          {filePath && <span className="min-w-0 break-all text-xs text-slate-500" title={filePath}>{filePath.split('/').pop()}</span>}
        </div>
        {filePath && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex items-center gap-2">
              <label htmlFor={sliderId} className="shrink-0 text-xs font-medium text-slate-600">列数</label>
              <div className="relative flex h-8 w-20 items-center sm:w-28">
                <input
                  id={sliderId}
                  aria-valuetext={columnLabel}
                  type="range"
                  min={0}
                  max={MAX_COLUMNS}
                  step={1}
                  value={columns}
                  onChange={event => changeColumns(event.currentTarget.valueAsNumber)}
                  className="relative z-10 w-full cursor-pointer accent-blue-600 focus-visible:outline-blue-500"
                />
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 bottom-0.5 flex justify-between">
                  {columnMarks.map(mark => <span key={mark} className="h-[3px] w-px bg-slate-300" />)}
                </div>
              </div>
              <span aria-hidden="true" className="w-9 shrink-0 whitespace-nowrap rounded bg-slate-100 px-1 py-0.5 text-center text-xs font-medium tabular-nums text-slate-700">{columnLabel}</span>
            </div>
            <details ref={themePicker} className="group min-[480px]:relative">
              <summary className="flex h-8 cursor-pointer list-none items-center gap-2 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-blue-500 [&::-webkit-details-marker]:hidden">
                <Layers className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                选择主题 <span className="min-w-5 rounded bg-slate-100 px-1 text-center text-xs tabular-nums text-slate-600">{shown.length}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500 group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="absolute right-3 top-full z-20 mt-2 w-[min(14rem,calc(100vw-8rem))] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg min-[480px]:right-0">
                <div aria-hidden="true" className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-xs">
                  <span className="font-medium text-slate-700">预览主题</span>
                  <span className="shrink-0 tabular-nums text-slate-500">已选 {shown.length} 项</span>
                </div>
                <fieldset className="max-h-64 min-w-0 overflow-y-auto p-1.5 [scrollbar-gutter:stable]">
                  <legend className="sr-only">选择要比对的主题</legend>
                  {themes.map(theme => {
                    const checked = selected.includes(theme.id);
                    return (
                      <label key={theme.id} className={`grid min-h-8 cursor-pointer grid-cols-[1rem_minmax(0,1fr)] items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-slate-100 ${checked ? 'bg-blue-50/70 text-slate-900' : 'text-slate-700'}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={event => onSelectionChange(event.target.checked
                            ? [...selected, theme.id]
                            : selected.filter(id => id !== theme.id))}
                          className="m-0 h-4 w-4 accent-blue-600"
                        />
                        <span className="break-words">{theme.name}</span>
                      </label>
                    );
                  })}
                </fieldset>
              </div>
            </details>
          </div>
        )}
      </header>
      {!filePath || !shown.length ? (
        <div className="grid min-h-0 flex-1 place-content-center gap-2 px-4 text-center text-sm text-slate-500">
          <PanelTop className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          {filePath ? '勾选主题后，就能在这里并排预览。' : '从左侧选一篇文稿，看看它在不同主题下的样子。'}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-3 py-4 sm:px-5">
          <div className="grid items-start gap-4" style={{ gridTemplateColumns: gridColumns }}>
            {shown.map(theme => <ThemeCard key={theme.id} theme={theme} markup={markup} />)}
          </div>
        </div>
      )}
    </section>
  );
}
