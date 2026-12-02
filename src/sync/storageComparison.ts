import type { GitHubConfig } from '../types/type';
import { listAllEntries, readTextFile } from '../storage/opfsFs';
import { toLogicalPath } from '../storage/pathUtils';
import { getFileBaseline } from '../storage/syncBaseline';
import { gitBlobSha1 } from './gitSha';
import { GitHubClient } from './githubClient';
import { remoteFilePath, safeFailure, startJournal } from './journal';

export function syncableLocal(path: string) {
  return (path.startsWith('files/') && /\.md$/.test(path)) ||
    (path.startsWith('.themes/') && /\.css$/.test(path));
}
export function syncableRemote(repoPath: string, cfg: GitHubConfig) {
  const root = (cfg.basePath ? cfg.basePath + '/' : '') + '.markmuse/';
  return repoPath.startsWith(root) && syncableLocal(repoPath.slice(root.length));
}

export async function inspectStorage(cfg: GitHubConfig) {
  const log = startJournal('只读检查', cfg);
  const totals = { same: 0, local: 0, remote: 0, different: 0, unknown: 0 };
  try {
    const remote = new Map((await new GitHubClient(cfg).listMarkMuseFiles(true))
      .filter(file => syncableRemote(file.repoPath, cfg)).map(file => [file.localPath, file]));
    const local = (await listAllEntries()).filter(f => !f.isDirectory && syncableLocal(f.path));
    for (const file of local) {
      const path = toLogicalPath(file.path);
      const other = remote.get(path);
      remote.delete(path);
      try {
        const text = await readTextFile(file.path);
        if (text === null) throw new Error();
        if (!other) {
          totals.local++;
          log.add(getFileBaseline(path, cfg) ? '仅本地：曾同步，远程目前未找到' : '仅本地', path, remoteFilePath(cfg, path));
          continue;
        }
        const sha = await gitBlobSha1(text);
        if (sha === other.sha) { totals.same++; continue; }
        totals.different++;
        const baseline = getFileBaseline(path, cfg);
        const detail = !baseline ? '无同步基线' : baseline === other.sha ? '本地有变更' :
          baseline === sha ? '远程有变更' : '两边均有变更';
        log.add('同路径、内容不同：' + detail, path, other.repoPath);
      } catch {
        totals.unknown++;
        log.add('本地读取失败，未比较', path, other?.repoPath);
      }
    }
    for (const other of remote.values()) {
      totals.remote++;
      log.add('仅远程（没有同路径的本地文件）', other.localPath, other.repoPath);
    }
    log.finish(totals.unknown ? '部分完成' : '完成', `一致 ${totals.same} · 仅本地 ${totals.local} · 仅远程 ${totals.remote} · 内容不同 ${totals.different}${totals.unknown ? ` · 未比较 ${totals.unknown}` : ''}`);
  } catch (error) {
    log.add(safeFailure(error));
    log.finish('失败', '无法完成比较；不能据此判定远程为空');
  }
}
