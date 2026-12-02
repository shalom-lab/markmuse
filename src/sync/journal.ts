import { syncStorageKey } from '../storage/syncStorageKeys';
import type { GitHubConfig } from '../types/type';

export type JournalKind = '批量移动' | '批量删除' | '移动文件或文件夹' | '移动文件' | '重命名' | '新建文件' | '新建文件夹' | '删除文件' | '删除文件夹' | '清空本地文稿' | '手动保存' | '新建主题' | '更新主题' | '删除主题'
  | '手动增量推送' | '自动增量推送' | '覆盖本地' | '覆盖远程' | '只读检查';
export type Step = { label: string; local?: string; remote?: string };
export type JournalEntry = {
  id: string; time: string; duration?: number; kind: JournalKind;
  state: '完成' | '部分完成' | '失败'; summary: string; target?: string; steps: Step[]; omitted?: number;
};

const key = syncStorageKey('activity-journal:v1');
export const JOURNAL_EVENT = 'markmuse-journal-change';
export const JOURNAL_LIMIT = 120;
export const DETAIL_LIMIT = 200;
const BUDGET = 700_000;
let recent: JournalEntry[] = [];
let persisted = true;

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === key && event.newValue === null) {
      recent = [];
      persisted = true;
    }
  });
}

// Only this instance's journal is removed; sync config and OPFS are not touched.
export function clearJournal(): boolean {
  try {
    localStorage.removeItem(key);
  } catch {
    return false;
  }
  recent = [];
  persisted = true;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(JOURNAL_EVENT));
  return true;
}

function readStored(): JournalEntry[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(data) ? data.filter(e => e && typeof e.id === 'string' && typeof e.time === 'string' && Number.isFinite(Date.parse(e.time)) && Array.isArray(e.steps)).slice(0, JOURNAL_LIMIT) : [];
  } catch { return []; }
}
export function readJournal() {
  const all = new Map([...readStored(), ...recent].map(e => [e.id, e]));
  return [...all.values()].reverse().sort((a, b) => b.time.localeCompare(a.time)).slice(0, JOURNAL_LIMIT);
}
export function journalIsPersisted() { return persisted; }
export function remoteRoot(cfg: GitHubConfig) {
  return (cfg.basePath ? cfg.basePath + '/' : '') + '.markmuse';
}
export function remoteTarget(cfg: GitHubConfig) {
  return `${cfg.owner}/${cfg.repo} · ${cfg.branch} · ${remoteRoot(cfg)}`;
}
export function remoteFilePath(cfg: GitHubConfig, path: string) {
  return remoteRoot(cfg) + '/' + (path.startsWith('.themes/') ? path : 'files/' + path);
}
// Never persist request/response payloads, stack traces, credentials or file content.
export function safeFailure(error: unknown) {
  const status = (error as {status?: unknown} | null)?.status;
  if (status === 401) return 'GitHub 凭证未通过验证';
  if (status === 403 || status === 429) return `GitHub 拒绝请求或达到请求限制（${status}）`;
  if (status === 404) return 'GitHub 未找到资源或当前无权访问（404）';
  if (status === 409 || status === 422) return `GitHub 拒绝变更，可能有版本冲突（${status}）`;
  if (typeof status === 'number' && status >= 500 && status < 600) return `GitHub 服务暂时不可用（${status}）`;
  const message = (error as {message?: unknown} | null)?.message;
  if (typeof message === 'string') {
    if (message.startsWith('GitHub Token 权限不足') || message.includes('可能受保护或 Token 对该分支没有写入权限')) return '凭证没有写入权限或 GitHub 分支受保护';
    if (message.startsWith('文件路径不存在：')) return 'GitHub 路径没有找到';
    if (message.includes('不存在或仓库不存在。请检查分支名称')) return 'GitHub 仓库或分支未找到';
    if (message.startsWith('已有同步任务正在执行') || message.startsWith('其他页面正在同步')) return '已有同步任务，未启动本次操作';
    if (message === '目录太大，无法完整比较' || message === '远程同步路径不是目录') return message;
    if (message.includes('同名')) return '目标已存在同名项目，未覆盖';
    if (message === '无法读取本地文件，已停止推送此文件') return message;
  }
  if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'QuotaExceededError') return '浏览器存储空间不足';
  return '操作未完成，请重试并留意页面提示';
}
export function startJournal(kind: JournalKind, cfg?: GitHubConfig) {
  const start = Date.now();
  const steps: Step[] = [];
  let omitted = 0;
  return {
    add(label: string, local?: string, remote?: string) {
      if (steps.length >= DETAIL_LIMIT) { omitted++; return; }
      steps.push({ label, local, remote });
    },
    finish(state: JournalEntry['state'], summary: string) {
      const entry: JournalEntry = {
        id: globalThis.crypto?.randomUUID?.() ?? `${start}-${Math.random()}`,
        time: new Date(start).toISOString(), duration: Date.now() - start,
        kind, state, summary, target: cfg ? remoteTarget(cfg) : undefined, steps, omitted
      };
      let entries = [entry, ...readJournal()].slice(0, JOURNAL_LIMIT);
      while (entries.length > 1 && JSON.stringify(entries).length > BUDGET) entries.pop();
      try {
        localStorage.setItem(key, JSON.stringify(entries));
        recent = [];
        persisted = true;
      } catch {
        recent = entries.slice().reverse();
        persisted = false;
      }
      if (typeof window !== 'undefined') window.dispatchEvent(new Event(JOURNAL_EVENT));
    },
  };
}
export type Journal = ReturnType<typeof startJournal>;

export async function journalLocal<T>(kind: JournalKind, path: string, run: () => Promise<T>, next?: string): Promise<T> {
  const log = startJournal(kind);
  const label = next ? `${kind}：${path} → ${next}` : kind;
  try {
    const result = await run();
    log.add(label, next ?? path);
    log.finish('完成', `${next ? path + ' → ' + next : path} · 仅本地，未修改 GitHub`);
    return result;
  } catch (error) {
    log.add(label, next ?? path);
    log.add(safeFailure(error));
    log.finish('失败', '本地操作未完整完成，未访问或修改 GitHub');
    throw error;
  }
}

export function journalText(e: JournalEntry) {
  return [
    `[${e.time}] ${e.kind} · ${e.state}${e.duration !== undefined ? `（${e.duration} ms）` : ''}`,
    e.target ? `GitHub：${e.target}` : '',
    e.summary,
    ...e.steps.map(s => [s.label, s.local === undefined ? '' : `本地：${s.local}`, s.remote === undefined ? '' : `远程：${s.remote}`].filter(Boolean).join(' | ')),
    e.omitted ? `另有 ${e.omitted} 条明细未保留。` : '',
  ].filter(Boolean).join('\n');
}
