import { useEffect, useMemo, useRef } from 'react';
import { ChevronDown, Layers, PanelTop } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import type { Theme } from '../types/type';
import { createPreviewRenderer } from '../utils/preview';
import { sanitizePreview } from '../utils/sanitizePreview';
import highlightCss from 'highlight.js/styles/github-dark.css?inline';
import mathCss from 'katex/dist/katex.min.css?inline';

const baseCss = `
  *, *::before, *::after { box-sizing: border-box; }
  #markmuse { display: flow-root; min-height: 100%; padding: 0 1rem; overflow-wrap: anywhere; }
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
    <article className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <h2 className="flex min-h-10 items-center gap-2 border-b border-slate-100 px-3.5 text-sm font-medium text-slate-700">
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
        className="h-[min(64vh,42rem)] min-h-56 overflow-auto [contain:layout_paint] focus-visible:outline-blue-500"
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
  const renderer = useMemo(createPreviewRenderer, []);
  const markup = useMemo(() => filePath ? renderer.render(content) : '', [renderer, filePath, content]);
  const fallback = themes.find(theme => theme.id !== currentTheme.id);
  const selected = selectedIds ?? [currentTheme.id, ...(fallback ? [fallback.id] : [])];
  const shown = themes.filter(theme => selected.includes(theme.id));

  return (
    <section id="theme-comparison" aria-label="主题比对" className="flex h-full min-h-0 flex-col bg-slate-50">
      <header className="z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 className="shrink-0 text-sm font-semibold text-slate-900">主题比对</h1>
          {filePath && <span className="min-w-0 break-all text-xs text-slate-500" title={filePath}>{filePath.split('/').pop()}</span>}
        </div>
        {filePath && (
          <details className="group relative">
            <summary className="flex cursor-pointer list-none items-center gap-2 whitespace-nowrap rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
              <Layers className="h-4 w-4 text-slate-500" aria-hidden="true" />
              选择主题 <span className="rounded bg-slate-100 px-1.5 text-xs tabular-nums text-slate-600">{shown.length}</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-500 group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="absolute z-20 mt-2 w-[min(14rem,calc(100vw-8rem))] rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg min-[480px]:right-0 min-[480px]:w-56">
              <fieldset className="max-h-64 overflow-auto">
                <legend className="sr-only">选择要比对的主题</legend>
                {themes.map(theme => (
                  <label key={theme.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-slate-700 hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={selected.includes(theme.id)}
                      onChange={event => onSelectionChange(event.target.checked
                        ? [...selected, theme.id]
                        : selected.filter(id => id !== theme.id))}
                      className="h-4 w-4 shrink-0 accent-blue-600"
                    />
                    <span className="break-words">{theme.name}</span>
                  </label>
                ))}
              </fieldset>
            </div>
          </details>
        )}
      </header>
      {!filePath || !shown.length ? (
        <div className="grid min-h-0 flex-1 place-content-center gap-2 px-4 text-center text-sm text-slate-500">
          <PanelTop className="mx-auto h-6 w-6 text-slate-400" aria-hidden="true" />
          {filePath ? '勾选主题后，就能在这里并排预览。' : '从左侧选一篇文稿，看看它在不同主题下的样子。'}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto px-3 py-4 sm:px-5">
          <div className="grid items-start gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,18rem),1fr))]">
            {shown.map(theme => <ThemeCard key={theme.id} theme={theme} markup={markup} />)}
          </div>
        </div>
      )}
    </section>
  );
}
