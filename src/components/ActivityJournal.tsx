import { useEffect, useState } from 'react';
import { ArrowLeftRight, Clipboard, History } from 'lucide-react';
import { getGitHubConfig } from '../services/settingsStorage';
import { inspectStorage } from '../sync/storageComparison';
import { JOURNAL_EVENT, JOURNAL_LIMIT, journalIsPersisted, journalText, readJournal, remoteTarget } from '../sync/journal';

const button = 'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline-blue-500 disabled:opacity-50';
const formatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', hour12: false });

export default function ActivityJournal() {
  const [entries, setEntries] = useState(readJournal);
  const [filter, setFilter] = useState('全部');
  const [query, setQuery] = useState('');
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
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

  return (
    <section aria-labelledby="activity-title" className="h-full overflow-auto bg-slate-50/70">
      <div className="mx-auto max-w-5xl space-y-5 p-3 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 id="activity-title" className="flex items-center gap-2 text-xl font-semibold tracking-tight text-slate-900">
              <History size={20} aria-hidden="true" />工作区日志
            </h1>
            <p className="mt-1 text-sm text-slate-600">查看本地文件与 GitHub 的关系，以及每次操作的结果。</p>
          </div>
          <button type="button" className={button} disabled={!cfg || checking} onClick={() => void check()}>
            <ArrowLeftRight size={15} aria-hidden="true" />{checking ? '正在检查…' : '检查本地与远程'}
          </button>
        </header>

        <div className="grid gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-2">
          <div className="min-w-0 bg-white p-3.5">
            <div className="text-sm font-medium text-slate-900">本地 · 当前浏览器</div>
            <p className="mt-1 text-xs text-slate-600">只检查已保存的文稿和自定义主题，不读取未保存的编辑内容。</p>
          </div>
          <div className="min-w-0 bg-white p-3.5">
            <div className="text-sm font-medium text-slate-900">远程 · GitHub</div>
            <p className="mt-1 break-all text-xs text-slate-600">{cfg ? remoteTarget(cfg) : '尚未配置。可在「设置」中配置 GitHub 同步。'}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 text-xs text-slate-600">
            搜索路径或操作
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="例如：笔记.md"
              className="mt-1 block w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm" />
          </label>
          <label className="text-xs text-slate-600">
            筛选
            <select className="mt-1 block rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm"
              value={filter} onChange={e => setFilter(e.target.value)}>
              {['全部', '本地操作', '同步与检查', '失败或部分完成'].map(label => <option key={label}>{label}</option>)}
            </select>
          </label>
          <button type="button" className={button} disabled={!shown.length}
            onClick={() => void copy(shown.map(journalText).join('\n\n'))}><Clipboard aria-hidden="true" size={14} />复制筛选结果</button>
        </div>

        <div role="status" className="text-xs text-slate-600">
          {notice || (journalIsPersisted()
            ? `显示 ${shown.length} 条。日志仅保存在当前站点的浏览器内，最多保留最近 ${JOURNAL_LIMIT} 次操作。不记录凭证或文稿正文。`
            : '浏览器存储空间不足，新日志暂时只保留在此页面。请先复制需要的记录。')}
        </div>

        {shown.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-600">
          {entries.length ? '没有符合条件的记录。' : '还没有日志。新操作才会记录，不会补写历史。'}
        </p>}
        <div className="space-y-2">
          {shown.map(entry => (
            <article key={entry.id} className="rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-wrap items-start justify-between gap-2 p-3.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-medium text-slate-900">{entry.kind}</h2>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${entry.state === '完成' ? 'bg-slate-100 text-slate-700' : 'bg-amber-50 text-amber-900'}`}>{entry.state}</span>
                    <time dateTime={entry.time} className="text-xs text-slate-500">{formatter.format(new Date(entry.time))}</time>
                  </div>
                  <p className="mt-1.5 break-words text-sm text-slate-700">{entry.summary}</p>
                </div>
                <button type="button" className={button} aria-label={`复制${entry.kind}日志`} onClick={() => void copy(journalText(entry))}>复制</button>
              </div>
              <details className="border-t border-slate-100 px-3.5 py-2 text-sm">
                <summary className="cursor-pointer text-slate-600">查看详情{entry.steps.length ? `（${entry.steps.length}）` : ''}</summary>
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
          ))}
        </div>
      </div>
    </section>
  );
}
