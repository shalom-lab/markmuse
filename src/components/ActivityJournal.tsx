import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, ChevronRight, Clipboard, FileText, History, Trash2 } from 'lucide-react';
import { getGitHubConfig } from '../services/settingsStorage';
import { inspectStorage } from '../sync/storageComparison';
import { JOURNAL_EVENT, JOURNAL_LIMIT, clearJournal, journalIsPersisted, journalText, readJournal, remoteTarget } from '../sync/journal';

const button = 'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline-blue-500 disabled:opacity-50';
const stateStyle = {
  完成: 'bg-emerald-50 text-emerald-800',
  部分完成: 'bg-amber-50 text-amber-900',
  失败: 'bg-rose-50 text-rose-800',
};
const formatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', hour12: false });

export default function ActivityJournal() {
  const [entries, setEntries] = useState(readJournal);
  const [filter, setFilter] = useState('全部');
  const [query, setQuery] = useState('');
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
  const clearDialog = useRef<HTMLDialogElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const cfg = getGitHubConfig();
  useEffect(() => {
    const refresh = () => setEntries(readJournal());
    window.addEventListener(JOURNAL_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(JOURNAL_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  const shown = entries.filter(entry =>
    (filter === '全部' || (filter === '失败或部分完成' && entry.state !== '完成')
      || (filter === '本地操作' && !entry.target) || (filter === '同步与检查' && entry.target)) &&
    journalText(entry).toLowerCase().includes(query.trim().toLowerCase()));

  const check = async () => {
    const actual = getGitHubConfig();
    if (!actual || checking) return;
    setChecking(true);
    setNotice('');
    try {
      await inspectStorage(actual);
      setFilter('同步与检查');
      setQuery('');
    } finally { setChecking(false); }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('已复制');
    } catch { setNotice('浏览器未授予剪贴板权限。可展开详情后手动选择并复制。'); }
  };

  const confirmClear = () => {
    if (!clearJournal()) {
      clearDialog.current?.close();
      setNotice('清空失败，原日志仍在。请检查浏览器的存储权限。');
      clearButton.current?.focus();
      return;
    }
    clearDialog.current?.close();
    setQuery('');
    setFilter('全部');
    setNotice('已清空当前站点的日志。');
    searchBox.current?.focus();
  };

  return (
    <section aria-labelledby="activity-title" className="h-full overflow-auto bg-slate-50/70">
      <div className="mx-auto max-w-5xl space-y-5 p-3 sm:p-6 lg:p-8">
        <header className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-slate-900 text-white"><History size={20} aria-hidden="true" /></span>
              <div>
                <h1 id="activity-title" className="text-lg font-semibold tracking-tight text-slate-900">工作区日志</h1>
                <p className="mt-0.5 text-xs text-slate-600">本地操作、GitHub 同步与差异检查</p>
              </div>
            </div>
            <button type="button" ref={clearButton} className={button + ' hover:border-rose-200 hover:bg-rose-50 hover:text-rose-800'}
              disabled={!entries.length} onClick={() => clearDialog.current?.showModal()}>
              <Trash2 size={14} aria-hidden="true" />清空日志
            </button>
          </div>
          <div className="grid gap-px border-t border-slate-200 bg-slate-200 sm:grid-cols-2">
            <div className="min-w-0 bg-slate-50 px-4 py-3 sm:px-5">
              <p className="text-xs font-semibold text-slate-800">本地 · 当前浏览器</p>
              <p className="mt-1 text-xs text-slate-600">检查已保存的文稿和自定义主题</p>
            </div>
            <div className="min-w-0 bg-slate-50 px-4 py-3 sm:px-5">
              <p className="text-xs font-semibold text-slate-800">远程 · GitHub</p>
              <p className="mt-1 break-all text-xs text-slate-600">{cfg ? remoteTarget(cfg) : '未配置，可在「设置」中连接 GitHub'}</p>
            </div>
          </div>
        </header>

        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 basis-full text-xs font-medium text-slate-600 sm:flex-1">
            搜索路径或操作
            <input ref={searchBox} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="例如：笔记.md"
              className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-normal focus:outline-blue-500" />
          </label>
          <label className="text-xs font-medium text-slate-600">
            筛选
            <select className="mt-1 block rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm font-normal"
              value={filter} onChange={e => setFilter(e.target.value)}>
              {['全部', '本地操作', '同步与检查', '失败或部分完成'].map(label => <option key={label}>{label}</option>)}
            </select>
          </label>
          <button type="button" className={button} disabled={!shown.length}
            onClick={() => void copy(shown.map(journalText).join('\n\n'))}><Clipboard aria-hidden="true" size={14} />复制筛选结果</button>
          <button type="button" className={button} disabled={!cfg || checking} onClick={() => void check()}>
            <ArrowLeftRight size={14} aria-hidden="true" />{checking ? '正在检查…' : '检查本地与远程'}
          </button>
        </div>

        <div role="status" className="text-xs text-slate-600">
          {notice || (journalIsPersisted()
            ? `显示 ${shown.length} 条。日志仅保存在当前站点的浏览器内，最多保留最近 ${JOURNAL_LIMIT} 次操作。不记录凭证或文稿正文。`
            : '浏览器存储空间不足，新日志暂时只保留在此页面。请先复制需要的记录。')}
        </div>

        {shown.length === 0 && <p className="rounded-xl border border-dashed border-slate-200 bg-white/60 p-8 text-center text-sm text-slate-600">
          {entries.length ? '没有符合条件的记录。' : '还没有日志。新操作才会记录，不会补写历史。'}
        </p>}
        <div className="space-y-2">
          {shown.map(entry => {
            const Icon = entry.kind === '覆盖本地' ? ArrowDownToLine : entry.kind.includes('推送') || entry.kind === '覆盖远程'
              ? ArrowUpFromLine : entry.kind === '只读检查' ? ArrowLeftRight : FileText;
            return (
              <article key={entry.id} className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-start gap-3 px-4 py-3.5">
                  <span className="mt-0.5 hidden size-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600 sm:grid">
                    <Icon size={16} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-medium text-slate-900">{entry.kind}</h2>
                      <span className={`rounded-full px-2 py-0.5 text-xs ${stateStyle[entry.state]}`}>{entry.state}</span>
                      <time dateTime={entry.time} className="text-xs text-slate-500">{formatter.format(new Date(entry.time))}</time>
                    </div>
                    <p className="mt-1.5 break-words text-sm text-slate-700">{entry.summary}</p>
                  </div>
                  <button type="button" className={button} aria-label={`复制${entry.kind}日志`} onClick={() => void copy(journalText(entry))}>复制</button>
                </div>
                <details className="border-t border-slate-100 px-3.5 py-2 text-sm">
                  <summary className="group flex min-h-7 cursor-pointer list-none items-center gap-1 font-medium text-slate-600 hover:text-slate-900 [&::-webkit-details-marker]:hidden">
                    <ChevronRight size={15} className="transition-transform [[open]_&]:rotate-90" aria-hidden="true" />
                    查看详情{entry.steps.length ? `（${entry.steps.length}）` : ''}
                  </summary>
                  {entry.target && <p className="mt-2 break-all text-xs text-slate-600">GitHub：{entry.target}</p>}
                  <ol className="mt-2 max-h-80 space-y-2 overflow-auto text-sm">
                    {entry.steps.map((step, i) => (
                      <li key={i} className="rounded-md bg-slate-50 px-3 py-2">
                        <p className="break-words font-medium text-slate-800">{step.label}</p>
                        {(step.local !== undefined || step.remote !== undefined) &&
                          <dl className="mt-1 grid gap-2 text-xs sm:grid-cols-2">
                            {step.local !== undefined && <div className="min-w-0"><dt className="text-slate-500">本地路径</dt><dd className="break-all font-mono text-slate-700">{step.local}</dd></div>}
                            {step.remote !== undefined && <div className="min-w-0"><dt className="text-slate-500">远程路径</dt><dd className="break-all font-mono text-slate-700">{step.remote}</dd></div>}
                          </dl>}
                      </li>
                    ))}
                  </ol>
                  {!!entry.omitted && <p className="mt-2 text-xs text-slate-600">另有 {entry.omitted} 条明细未保留。</p>}
                </details>
              </article>
            );
          })}
        </div>
        <dialog ref={clearDialog} aria-labelledby="clear-journal-title" aria-describedby="clear-journal-description"
          className="w-[min(25rem,calc(100%_-_2rem))] rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-900/35">
          <div className="flex items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-rose-50 text-rose-700"><Trash2 size={17} aria-hidden="true" /></span>
            <h2 id="clear-journal-title" className="text-base font-semibold">清空此站的操作日志？</h2>
          </div>
          <p id="clear-journal-description" className="mt-3 text-sm leading-6 text-slate-600">
            将删除当前浏览器中此站点的全部 {entries.length} 条日志，不只是筛选出的记录。此操作无法撤销，不影响文稿、设置、GitHub 或另一站的日志。
          </p>
          <form method="dialog" className="mt-5 flex flex-wrap justify-end gap-2">
            <button autoFocus type="submit" className={button}>取消</button>
            <button type="button" onClick={confirmClear} className="rounded-md bg-rose-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-rose-800 focus-visible:outline-rose-700">确认清空</button>
          </form>
        </dialog>
      </div>
    </section>
  );
}
