// OPFS 文件系统封装（异步 API）
// 目前主要用于 Markdown 文件的本地存储和同步

import type { FsEntry } from '../types/type';
import { OPFS_ROOT_NAME } from './syncStorageKeys';

// Default installations keep their existing directory; named ones never fall back to it.
export async function getAppRootDir(): Promise<FileSystemDirectoryHandle> {
  const root = await (navigator.storage as any).getDirectory();
  const appDir = await root.getDirectoryHandle(OPFS_ROOT_NAME, { create: true });
  return appDir;
}

// 列出整个文件树（递归）
export async function listAllEntries(): Promise<FsEntry[]> {
  const root = await getAppRootDir();
  const result: FsEntry[] = [];

  async function walk(dir: FileSystemDirectoryHandle, prefix: string) {
    for await (const [name, handle] of (dir as any).entries()) {
      const fullPath = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === 'directory') {
        result.push({ path: fullPath, isDirectory: true });
        await walk(handle as FileSystemDirectoryHandle, fullPath);
      } else {
        result.push({ path: fullPath, isDirectory: false });
      }
    }
  }

  await walk(root, '');
  return result;
}

// 读取文本文件内容，不存在时返回 null
export async function readTextFile(path: string): Promise<string | null> {
  try {
    const root = await getAppRootDir();
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) return null;

    let dir: FileSystemDirectoryHandle = root;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create: false });
    }

    const fileHandle = await dir.getFileHandle(parts[parts.length - 1], { create: false });
    const file = await fileHandle.getFile();
    return await file.text();
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
    return null;
  }
}

let pendingFsWrite: Promise<unknown> = Promise.resolve();
function withFsWrite<T>(operation: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(OPFS_ROOT_NAME + ':rename', operation);
  const next = pendingFsWrite.then(operation);
  pendingFsWrite = next.catch(() => {});
  return next;
}

// 写入文本文件（自动创建中间目录）
export async function writeTextFile(path: string, content: string, mode: 'upsert' | 'existing' | 'new' = 'upsert'): Promise<void> {
  return withFsWrite(async () => {
    const root = await getAppRootDir();
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) return;

    const create = mode !== 'existing';
    let dir: FileSystemDirectoryHandle = root;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create });
    }

    const name = parts[parts.length - 1];
    if (mode === 'new' && (await collection(dir)).has(name)) throw new Error(`「${name}」已存在，未覆盖`);
    const fileHandle = await dir.getFileHandle(name, { create });
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
  });
}

// 删除文件（如果存在）
export async function deleteFile(path: string): Promise<void> {
  return withFsWrite(async () => {
    const root = await getAppRootDir();
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) return;

    let dir: FileSystemDirectoryHandle = root;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create: false });
    }

    try {
      await dir.removeEntry(parts[parts.length - 1], { recursive: false });
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
      // 删除不存在的条目视为成功
    }
  });
}

// 创建目录（自动创建中间目录）
export async function createDirectory(path: string, exclusive = false): Promise<void> {
  return withFsWrite(async () => {
    const root = await getAppRootDir();
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) return;

    let dir: FileSystemDirectoryHandle = root;
    for (const part of parts.slice(0,-1)) dir = await dir.getDirectoryHandle(part, { create: true });
    const name = parts[parts.length - 1];
    if (exclusive && (await collection(dir)).has(name)) throw new Error(`「${name}」已存在`);
    await dir.getDirectoryHandle(name, { create: true });
  });
}

// 删除目录（递归删除）
export async function deleteDirectory(path: string): Promise<void> {
  return withFsWrite(async () => {
    const root = await getAppRootDir();
    const parts = path.split('/').filter(Boolean);
    if (parts.length === 0) return;

    let dir: FileSystemDirectoryHandle = root;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create: false });
    }

    try {
      await dir.removeEntry(parts[parts.length - 1], { recursive: true });
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
      // 删除不存在的条目视为成功
    }
  });
}

type Entry = FileSystemDirectoryHandle | FileSystemFileHandle;

async function copyEntry(source: Entry, parent: FileSystemDirectoryHandle, name: string): Promise<void> {
  if (source.kind === 'directory') {
    const target = await parent.getDirectoryHandle(name, { create: true });
    for await (const [childName, child] of (source as any).entries()) {
      await copyEntry(child, target, childName);
    }
    return;
  }

  const file = await source.getFile();
  const target = await parent.getFileHandle(name, { create: true });
  const writable = await target.createWritable();
  try {
    await writable.write(file);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

// Copy first; keep the complete source until the copy succeeds.
async function relocateEntry(oldPath: string, newPath: string, fileOnly: boolean): Promise<void> {
  const oldParts = oldPath.split('/');
  const newParts = newPath.split('/');
  const oldName = oldParts.pop();
  const newName = newParts.pop();
  if (!oldName || !newName || [...oldParts, ...newParts, oldName, newName]
    .some(part => !part || part === '.' || part === '..')) {
    throw new Error('文件路径无效');
  }
  if (oldPath === newPath) return;

  await withFsWrite(async () => {
    const root = await getAppRootDir();
    let sourceParent = root;
    for (const part of oldParts) sourceParent = await sourceParent.getDirectoryHandle(part);
    let targetParent = root;
    for (const part of newParts) targetParent = await targetParent.getDirectoryHandle(part);
    let source: Entry | undefined;
    for await (const [name, entry] of (sourceParent as any).entries()) {
      if (name === oldName) source = entry;
    }
    if (!source) throw new Error(`"${oldName}" 不存在`);

    if (fileOnly && source.kind !== 'file') throw new Error('目前只支持移动文件');
    for await (const [name] of (targetParent as any).entries()) {
      if (name === newName) throw new Error(`目标位置已有 "${newName}"，未覆盖`);
    }

    try {
      await copyEntry(source, targetParent, newName);
    } catch (error) {
      try {
        await targetParent.removeEntry(newName, { recursive: true });
      } catch (cleanupError) {
        if (!(cleanupError instanceof DOMException && cleanupError.name === 'NotFoundError')) {
          throw new Error(`复制失败，原件已保留。清理目标失败：${cleanupError}`);
        }
      }
      throw error;
    }
    try {
      await sourceParent.removeEntry(oldName, { recursive: source.kind === 'directory' });
    } catch {
      throw new Error('已复制到目标位置，但无法移除原件，两份都已保留。');
    }
  });
}

export async function renameEntry(oldPath: string, newPath: string): Promise<void> {
  if (oldPath.slice(0, oldPath.lastIndexOf('/') + 1) !== newPath.slice(0, newPath.lastIndexOf('/') + 1)) {
    throw new Error('重命名需要在同一目录下进行');
  }
  await relocateEntry(oldPath, newPath, false);
}

export async function moveFileEntry(oldPath: string, newPath: string): Promise<void> {
  await relocateEntry(oldPath, newPath, true);
}

// 列出指定目录下的直接子项（不递归）
export async function listDirectory(path: string): Promise<FsEntry[]> {
  const root = await getAppRootDir();
  const parts = path.split('/').filter(Boolean);
  
  let dir: FileSystemDirectoryHandle = root;
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create: false });
  }
  
  const result: FsEntry[] = [];
  for await (const [name, handle] of (dir as any).entries()) {
    const fullPath = path ? `${path}/${name}` : name;
    result.push({
      path: fullPath,
      isDirectory: handle.kind === 'directory'
    });
  }
  
  return result;
}



export type LocalChange = { from: string; to: string | null };
export type BatchResult = { changed: LocalChange[]; failed: { path: string; reason: string }[] };
const atOrBelow = (path: string, root: string) => path === root || path.startsWith(root + '/');
export function selectionRoots(paths: readonly string[]): string[] {
  const result: string[] = [];
  const selected = new Set(paths);
  for (const path of selected) {
    const parts = path.split('/');
    if (!parts.some((_, i) => i > 0 && selected.has(parts.slice(0, i).join('/')))) result.push(path);
  }
  return result;
}
export function canMoveSelection(paths: readonly string[], dest: string): boolean {
  const roots = selectionRoots(paths);
  return roots.length > 0 && !roots.some(path => atOrBelow(dest, path)) &&
    roots.some(path => path.slice(0, Math.max(0, path.lastIndexOf('/'))) !== dest);
}

function checkedParts(path: string, allowRoot = false) {
  if (!path && allowRoot) return [];
  const list = path.split('/');
  if (list.some(p => !p || p === '.' || p === '..' || /[\\\0]/.test(p))) throw new Error('路径无效');
  return list;
}

async function exclusiveBatch<T>(run: (files: FileSystemDirectoryHandle) => Promise<T>) {
  // Prevent auto push (including from another tab) from observing the copy phase.
  if (!navigator.locks) throw new Error('当前浏览器无法安全锁定同步，请使用支持 Web Locks 的浏览器');
  return navigator.locks.request('markmuse-sync', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('正在同步，请等同步结束再操作');
    return withFsWrite(async () =>
      run(await (await getAppRootDir()).getDirectoryHandle('files')));
  });
}
async function collection(dir: FileSystemDirectoryHandle) {
  const entries = new Map<string, Entry>();
  for await (const [name, entry] of (dir as any).entries()) entries.set(name, entry);
  return entries;
}
async function existingParent(dir: FileSystemDirectoryHandle, parts: string[]) {
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  return dir;
}
async function resolveBatch(files: FileSystemDirectoryHandle, paths: readonly string[]) {
  paths.forEach(path => checkedParts(path));
  if (!paths.length) throw new Error('没有选择文件或文件夹');
  return Promise.all(selectionRoots(paths).map(async path => {
    const segments = checkedParts(path);
    const name = segments.pop()!;
    const parent = await existingParent(files, segments);
    const entry = (await collection(parent)).get(name);
    if (!entry) throw new Error(`找不到「${path}」，未执行批量操作`);
    return { path, name, parent, entry, folder: segments.join('/') };
  }));
}

export async function moveSelected(paths: readonly string[], destination: string): Promise<BatchResult> {
  checkedParts(destination, true);
  if (!canMoveSelection(paths, destination)) throw new Error('不能移进自身、子文件夹或原位置');
  return exclusiveBatch(async files => {
    const sources = (await resolveBatch(files, paths)).filter(item => item.folder !== destination);
    const target = await existingParent(files, checkedParts(destination, true));
    const occupied = await collection(target);
    const names = new Set<string>();
    for (const item of sources) {
      if (!destination && item.entry.kind === 'directory' && ['files', '.themes'].includes(item.name)) {
        throw new Error(`「${item.name}」是用于同步的保留目录名，不能移到根目录`);
      }
      if (occupied.has(item.name) || names.has(item.name)) {
        throw new Error(`目标有同名项「${item.name}」，整批未移动`);
      }
      names.add(item.name);
    }
    const copies: string[] = [];
    try {
      for (const item of sources) {
        copies.push(item.name); // Also clear an incomplete copy if its write throws.
        await copyEntry(item.entry, target, item.name);
      }
    } catch {
      const leftovers: string[] = [];
      for (const name of copies.reverse()) {
        try { await target.removeEntry(name, { recursive: true }); }
        catch (error) {
          if (!(error instanceof DOMException && error.name === 'NotFoundError')) leftovers.push(name);
        }
      }
      throw new Error(leftovers.length
        ? `复制失败，原位置未删；以下目标副本未能清理：${leftovers.join('、')}`
        : '复制失败，原位置未删，已清理目标副本');
    }
    const changed: LocalChange[] = [];
    const failed: BatchResult['failed'] = [];
    for (const item of sources) {
      const to = [destination, item.name].filter(Boolean).join('/');
      try {
        await item.parent.removeEntry(item.name, { recursive: item.entry.kind === 'directory' });
        changed.push({ from: item.path, to });
      } catch {
        failed.push({ path: item.path, reason: `「${to}」已有完整副本，但原位置未能完全移除，请检查两处` });
      }
    }
    return { changed, failed };
  });
}

export async function deleteSelected(paths: readonly string[]): Promise<BatchResult> {
  return exclusiveBatch(async files => {
    const sources = await resolveBatch(files, paths);
    const changed: LocalChange[] = [];
    const failed: BatchResult['failed'] = [];
    for (const item of sources) {
      try {
        await item.parent.removeEntry(item.name, { recursive: item.entry.kind === 'directory' });
        changed.push({ from: item.path, to: null });
      } catch {
        failed.push({ path: item.path, reason: '未能完整删除，请检查本地文件树' });
      }
    }
    return { changed, failed };
  });
}
