const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');

// Load the actual TypeScript with isolated storage/network adapters; no GitHub writes.
function load(file, mocks = {}, globals = {}) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace('import.meta.env.VITE_MARKMUSE_INSTANCE', '__testSiteInstance');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, {
    exports, __testSiteInstance: undefined, require: name => {
      if (!(name in mocks)) throw new Error('Missing mock: ' + name);
      return mocks[name];
    }, console, ...globals,
  });
  return exports;
}

const cfg = { owner: 'owner', repo: 'notes', branch: 'main', basePath: '', token: 'test' };
function storage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}
function syncKeys(instance) {
  return load('src/storage/syncStorageKeys.ts', {}, { __testSiteInstance: instance });
}

test('named build ignores legacy sync config, reloads its own values, and clears only its own keys', async () => {
  const localStorage = storage();
  let requests = 0;
  const Octokit = class { constructor() { requests++; } };
  const settingsFor = instance => load('src/services/settingsStorage.ts', {
    '../storage/syncStorageKeys': syncKeys(instance), '@octokit/rest': { Octokit },
  }, { localStorage });
  const original = settingsFor();
  await original.saveSettings({ autoSyncInterval: 15, defaultTheme: 'original' });
  original.saveGitHubConfig({ repo: 'example/old-notes', token: 'fake-old', basePath: 'old', branch: 'old-branch' });
  const named = settingsFor('test-site');
  assert.equal(localStorage.getItem('markmuse-token'), 'fake-old');
  assert.equal(named.getGitHubConfig(), null);
  assert.equal((await named.getSettings()).autoSyncInterval, 0);
  assert.equal(requests, 0);
  named.saveGitHubConfig({ repo: 'example/new-notes', token: 'fake-new', basePath: 'new', branch: 'new-branch' });
  await named.saveSettings({ autoSyncInterval: 45 });
  const reloaded = settingsFor('test-site');
  assert.deepEqual({ ...reloaded.getGitHubConfig() }, {
    owner: 'example', repo: 'new-notes', token: 'fake-new', basePath: 'new', branch: 'new-branch',
  });
  assert.equal((await reloaded.getSettings()).autoSyncInterval, 45);
  assert.equal(settingsFor('other-site').getGitHubConfig(), null);
  await reloaded.clearSettings();
  assert.equal(named.getGitHubConfig(), null);
  assert.equal((await named.getSettings()).autoSyncInterval, 0);
  assert.equal(original.getGitHubConfig().repo, 'old-notes');
  assert.equal(original.getGitHubConfig().token, 'fake-old');
  assert.equal((await original.getSettings()).autoSyncInterval, 15);
  assert.equal(localStorage.getItem('markmuse-default-theme'), 'original');
  assert.throws(() => syncKeys('markmuse'), /distinct lowercase/);
});

test('named build does not reuse original sync history even for the same remote', () => {
  const localStorage = storage();
  const baselineFor = instance => load('src/storage/syncBaseline.ts', {
    './syncStorageKeys': syncKeys(instance),
  }, { localStorage });
  const original = baselineFor();
  const named = baselineFor('test-site');
  original.updateFileBaseline('note.md', 'old-sha', cfg);
  assert.equal(named.getFileBaseline('note.md', cfg), undefined);
  named.updateFileBaseline('note.md', 'new-sha', cfg);
  assert.equal(original.getFileBaseline('note.md', cfg), 'old-sha');
  assert.equal(named.getFileBaseline('note.md', cfg), 'new-sha');
});


test('existing named settings keep GitHub credentials but do not carry over the shared workspace sync schedule or history', async () => {
  const localStorage = storage();
  const keys = syncKeys('test-site');
  const settings = load('src/services/settingsStorage.ts', {
    '../storage/syncStorageKeys': keys, '@octokit/rest': { Octokit: class {} },
  }, { localStorage });
  localStorage.setItem('markmuse-default-theme', 'legacy-theme');
  localStorage.setItem(keys.syncStorageKey('settings'), '{"autoSave":false,"autoSyncInterval":15}');
  localStorage.setItem(keys.syncStorageKey('repo'), 'example/named');
  localStorage.setItem(keys.syncStorageKey('token'), 'test');
  const oldBaselineKey = keys.syncStorageKey('sync-baseline:v2:') + JSON.stringify(['owner','notes','main','']);
  localStorage.setItem(oldBaselineKey, '{"note.md":"shared"}');
  const baselines = load('src/storage/syncBaseline.ts', { './syncStorageKeys': keys }, { localStorage });
  assert.equal(settings.getGitHubConfig().repo, 'named');
  assert.deepEqual({ ...await settings.getSettings() }, { autoSave: false, autoSyncInterval: 0 });
  assert.equal(baselines.getFileBaseline('note.md', cfg), undefined);
  baselines.updateFileBaseline('note.md', 'independent', cfg);
  assert.equal(baselines.getFileBaseline('note.md', cfg), 'independent');
  assert.equal(localStorage.getItem(oldBaselineKey), '{"note.md":"shared"}');
  await settings.saveSettings({ autoSyncInterval: 20, defaultTheme: 'named-theme' });
  assert.equal((await settings.getSettings()).autoSyncInterval, 20);
  assert.equal((await settings.getSettings()).defaultTheme, 'named-theme');
  assert.equal(localStorage.getItem('markmuse-default-theme'), 'legacy-theme');
});

function mockDirectory(name) {
  const items = new Map();
  const get = (entry, kind, create, make) => {
    if (!items.has(entry) && create) items.set(entry, make());
    if (!items.has(entry)) throw new DOMException('missing', 'NotFoundError');
    if (items.get(entry).kind !== kind) throw new DOMException('wrong type', 'TypeMismatchError');
    return items.get(entry);
  };
  return {
    name, kind: 'directory',
    async *entries() { yield* items; },
    getDirectoryHandle: async (entry, { create } = {}) =>
      get(entry, 'directory', create, () => mockDirectory(entry)),
    getFileHandle: async (entry, { create } = {}) =>
      get(entry, 'file', create, () => {
        let bytes = '';
        return {
          kind: 'file',
          getFile: async () => ({ text: async () => bytes }),
          createWritable: async () => ({
            write: async value => { bytes = typeof value === 'string' ? value : await value.text(); },
            close: async () => {}, abort: async () => {},
          }),
        };
      }),
    async removeEntry(entry) {
      if (!items.delete(entry)) throw new DOMException('missing', 'NotFoundError');
    },
  };
}

test('same-origin workspaces keep legacy files and isolate same-name drafts and theme metadata', async () => {
  const root = mockDirectory('origin');
  const lockNames = [];
  const navigator = {
    storage: { getDirectory: async () => root },
    locks: { request: async (name, action) => { lockNames.push(name); return action(); } },
  };
  const localStorage = storage();
  const workspace = instance => {
    const keys = syncKeys(instance);
    const opfs = load('src/storage/opfsFs.ts', { './syncStorageKeys': keys }, { navigator, DOMException });
    const themes = load('src/storage/themeStorage.ts', {
      './syncStorageKeys': keys, './opfsFs': opfs, '../themes': { themes: [] },
    }, { localStorage });
    return { opfs, themes, keys };
  };
  const original = workspace();
  await original.opfs.writeTextFile('files/note.md', '# original');
  await original.themes.createTheme('custom', 'Original', '#markmuse { color: red; }');
  const named = workspace('test-site');
  assert.equal((await original.opfs.getAppRootDir()).name, 'markmuse');
  assert.equal((await named.opfs.getAppRootDir()).name, 'markmuse-instance-test-site');
  assert.equal(await named.opfs.readTextFile('files/note.md'), null);
  assert.equal((await named.themes.listThemes()).length, 0);
  await named.opfs.writeTextFile('files/note.md', '# named');
  await named.themes.createTheme('custom', 'Named', '#markmuse { color: blue; }');
  assert.equal(await named.opfs.readTextFile('files/note.md'), '# named');
  assert.equal(await original.opfs.readTextFile('files/note.md'), '# original');
  assert.equal((await original.themes.listThemes())[0].name, 'Original');
  assert.equal((await named.themes.listThemes())[0].name, 'Named');
  assert.notEqual(named.keys.syncStorageKey('compare-columns'), original.keys.syncStorageKey('compare-columns'));
  lockNames.length = 0;
  await named.opfs.renameEntry('files/note.md', 'files/renamed.md');
  assert.deepEqual(lockNames, ['markmuse-instance-test-site:rename']);
  await named.opfs.deleteDirectory('files');
  await named.themes.deleteTheme('custom');
  assert.equal(await named.opfs.readTextFile('files/renamed.md'), null);
  assert.equal(await original.opfs.readTextFile('files/note.md'), '# original');
  assert.equal((await original.themes.listThemes())[0].name, 'Original');
  assert.equal((await workspace('another-site').opfs.listAllEntries()).length, 0);
});

function setup({ local = 'new', remote = 'old', baseline, failWrite = false } = {}) {
  const writes = [];
  const baselines = load('src/storage/syncBaseline.ts', { './syncStorageKeys': syncKeys() }, { localStorage: storage() });
  if (baseline) baselines.updateFileBaseline('note.md', baseline, cfg);
  const coordinator = load('src/sync/syncCoordinator.ts');
  const engine = load('src/sync/syncEngine.ts', {
    './journal': { startJournal: () => ({ add() {}, finish() {} }), safeFailure: () => 'error', remoteFilePath: (_, p) => p },
    './syncCoordinator': coordinator,
    '../storage/syncBaseline': baselines,
    '../storage/opfsFs': {
      listAllEntries: async () => [{ path: 'files/note.md', isDirectory: false }],
      readTextFile: async () => local,
    },
    './githubClient': { GitHubClient: class {
      async listMarkMuseFiles() { return remote ? [{ localPath: 'note.md', repoPath: '.markmuse/files/note.md', sha: remote }] : []; }
      async putFile(...args) {
        writes.push(args);
        if (failWrite) throw Object.assign(new Error('sha changed'), { status: 422 });
      }
      async getFile() { throw new Error('Must not fetch a new SHA and overwrite'); }
    } },
    './gitSha': { gitBlobSha1: async text => text },
    '../storage/pathUtils': { toLogicalPath: p => p.replace(/^files\//, ''), toPhysicalPath: p => 'files/' + p },
  });
  return { engine, coordinator, baselines, writes };
}

for (const scenario of [
  { name: 'push local-only changes with baseline SHA', baseline: 'old', pushed: 1 },
  { name: 'block first-sync same-name differences', pushed: 0 },
  { name: 'block remote-only changes', local: 'old', remote: 'remote-new', baseline: 'old', pushed: 0 },
  { name: 'block simultaneous changes', remote: 'remote-new', baseline: 'old', pushed: 0 },
  { name: 'block resurrection of remotely deleted file', remote: undefined, baseline: 'old', pushed: 0, deleted: true },
  { name: 'create new file when both remote and baseline absent', remote: undefined, pushed: 1, deleted: true },
]) {
  test(scenario.name, async () => {
    const context = setup({ ...scenario, ...(scenario.deleted ? { remote: null } : {}) });
    const result = await context.engine.syncAllMarkdownFiles(cfg);
    assert.equal(result.pushed, scenario.pushed);
    assert.equal(context.writes.length, scenario.pushed);
    assert.equal(result.errors.length, scenario.pushed ? 0 : 1);
    if (scenario.pushed) assert.equal(context.baselines.getFileBaseline('note.md', cfg), 'new');
  });
}

test('equal files establish baseline without uploading', async () => {
  const { engine, baselines, writes } = setup({ local: 'same', remote: 'same' });
  const result = await engine.syncAllMarkdownFiles(cfg);
  assert.equal(result.skipped, 1);
  assert.equal(writes.length, 0);
  assert.equal(baselines.getFileBaseline('note.md', cfg), 'same');
});

test('concurrent remote update does not retry or advance baseline', async () => {
  const { engine, writes, baselines } = setup({ baseline: 'old', failWrite: true });
  const result = await engine.syncAllMarkdownFiles(cfg);
  assert.equal(result.errors.length, 1);
  assert.equal(writes.length, 1);
  assert.equal(baselines.getFileBaseline('note.md', cfg), 'old');
});

test('baselines are isolated by repository, branch and directory', () => {
  const { baselines } = setup({ baseline: 'old' });
  for (const change of [{ repo: 'other' }, { branch: 'other' }, { basePath: 'other' }]) {
    assert.equal(baselines.getFileBaseline('note.md', { ...cfg, ...change }), undefined);
  }
});

test('pre-sync save failure stops all uploads and releases the lock', async () => {
  const { engine, coordinator, writes } = setup({ baseline: 'old' });
  const unregister = coordinator.registerSyncPreparation(async () => { throw new Error('disk full'); });
  await assert.rejects(engine.syncAllMarkdownFiles(cfg), /disk full/);
  assert.equal(writes.length, 0);
  unregister();
  assert.equal((await engine.syncAllMarkdownFiles(cfg)).pushed, 1);
});

test('manual and automatic sync cannot overlap', async () => {
  const { coordinator } = setup();
  let release;
  const first = coordinator.withSyncLock(() => new Promise(resolve => { release = resolve; }));
  await assert.rejects(coordinator.withSyncLock(async () => {}), /正在执行/);
  release();
  await first;
  await coordinator.withSyncLock(async () => {});
});

test('a different browser tab holding the lock prevents preparation', async () => {
  const coordinator = load('src/sync/syncCoordinator.ts', {}, {
    navigator: { locks: { request: async (_name, _options, callback) => callback(null) } },
  });
  let saved = false;
  coordinator.registerSyncPreparation(async () => { saved = true; });
  await assert.rejects(coordinator.withSyncLock(async () => {}), /其他页面/);
  assert.equal(saved, false);
});

test('quick file switch flushes edits without waiting for debounce', async () => {
  const { DraftSession } = load('src/storage/draftSession.ts');
  const writes = [];
  const draft = new DraftSession(async (...args) => writes.push(args));
  draft.open('a.md', 'old');
  draft.edit('latest');
  await draft.flush();
  draft.open('b.md', 'other');
  assert.deepEqual(writes, [['a.md', 'latest']]);
});

test('edits during a save are serialized and newest text remains dirty until saved', async () => {
  const { DraftSession } = load('src/storage/draftSession.ts');
  const writes = [];
  let release;
  const draft = new DraftSession(async (_path, text) => {
    writes.push(text);
    if (writes.length === 1) await new Promise(resolve => { release = resolve; });
  });
  draft.open('a.md', 'old');
  draft.edit('first');
  const first = draft.flush();
  await Promise.resolve();
  draft.edit('second');
  const second = draft.flush();
  release();
  await first;
  await second;
  assert.deepEqual(writes, ['first', 'second']);
  assert.equal(draft.dirty, false);
});

test('failed save preserves draft and later save retries successfully', async () => {
  const { DraftSession } = load('src/storage/draftSession.ts');
  let fail = true;
  const draft = new DraftSession(async () => { if (fail) throw new Error('disk full'); });
  draft.open('a.md', 'old');
  draft.edit('latest');
  await assert.rejects(draft.flush(), /disk full/);
  assert.equal(draft.content, 'latest');
  assert.equal(draft.dirty, true);
  fail = false;
  await draft.flush();
  assert.equal(draft.dirty, false);
});

function editorHarness() {
  const hooks = [];
  let cursor = 0;
  let fail = false;
  const files = new Map([['folder/a.md', 'old'], ['b.md', 'other']]);
  const notices = [];
  const jsx = (type, props) => ({ type, props });
  const mocks = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: {
      lazy: () => 'ThemeComparePanel',
      Suspense: 'Suspense',
      useState(initial) {
        const index = cursor++;
        if (!(index in hooks)) hooks[index] = initial;
        return [hooks[index], value => { hooks[index] = value; }];
      },
      useRef(initial) {
        const index = cursor++;
        if (!(index in hooks)) hooks[index] = { current: initial };
        return hooks[index];
      },
      useEffect() {},
    },
    '../sync/journal': { journalLocal: async (_, __, run) => run() },
    '../storage/draftSession': load('src/storage/draftSession.ts'),
    '../sync/syncCoordinator': { registerSyncPreparation() {} },
    '../services/settingsStorage': {},
    '../storage/syncStorageKeys': syncKeys(),
    '../utils/toast': { showToast: text => notices.push(text) },
    '../storage/fileTreeService': {
      getFileContent: async path => files.get(path) ?? null,
      saveFileContent: async (path, content) => {
        if (fail) throw new Error('disk full');
        files.set(path, content);
      },
    },
  };
  for (const name of ['Toolbar', 'FileTree', 'MarkdownEditor', 'SettingsPanel', 'ThemeManagePanel']) {
    mocks['../components/' + name] = { default: name };
  }
  const { default: EditorPage } = load('src/pages/EditorPage.tsx', mocks, {
    setTimeout: () => 1, clearTimeout() {},
  });
  function component(name) {
    cursor = 0;
    const visit = node => {
      if (!node || typeof node !== 'object') return undefined;
      if (node.type === name) return node.props;
      for (const child of [node.props?.children].flat()) {
        const found = visit(child);
        if (found) return found;
      }
    };
    return visit(EditorPage());
  }
  return { component, files, notices, failSave: () => { fail = true; } };
}

test('EditorPage actually flushes pending edits before changing selected file', async () => {
  const { component, files } = editorHarness();
  await component('FileTree').onSelectFile('folder/a.md');
  component('MarkdownEditor').onChange('latest');
  await component('FileTree').onSelectFile('b.md');
  assert.equal(files.get('folder/a.md'), 'latest');
  assert.equal(component('MarkdownEditor').currentFilePath, 'b.md');
});

test('EditorPage preserves selection and text when saving fails', async () => {
  const { component, failSave, files, notices } = editorHarness();
  await component('FileTree').onSelectFile('folder/a.md');
  component('MarkdownEditor').onChange('latest');
  failSave();
  await component('FileTree').onSelectFile('b.md');
  assert.equal(component('MarkdownEditor').content, 'latest');
  assert.equal(component('MarkdownEditor').currentFilePath, 'folder/a.md');
  assert.equal(files.get('folder/a.md'), 'old');
  assert.equal(notices.length, 1);
});

test('renaming a parent folder moves the editor path and subsequent saves', async () => {
  const { component, files } = editorHarness();
  await component('FileTree').onSelectFile('folder/a.md');
  component('MarkdownEditor').onChange('before rename');
  await component('FileTree').onMutate('folder', async () => {
    files.set('renamed/a.md', files.get('folder/a.md'));
    files.delete('folder/a.md');
    return 'renamed';
  });
  assert.equal(component('MarkdownEditor').currentFilePath, 'renamed/a.md');
  component('MarkdownEditor').onChange('after rename');
  await component('FileTree').onSelectFile('b.md');
  assert.equal(files.has('folder/a.md'), false);
  assert.equal(files.get('renamed/a.md'), 'after rename');
});

test('deleting the active folder closes the editor without resurrecting the file', async () => {
  const { component, files } = editorHarness();
  await component('FileTree').onSelectFile('folder/a.md');
  component('MarkdownEditor').onChange('latest');
  await component('FileTree').onMutate('folder', async () => {
    files.delete('folder/a.md');
    return null;
  });
  assert.equal(component('MarkdownEditor'), undefined);
  await component('FileTree').onSelectFile('b.md');
  assert.equal(files.has('folder/a.md'), false);
});

test('failed save prevents destructive file operation from running', async () => {
  const { component, failSave } = editorHarness();
  await component('FileTree').onSelectFile('folder/a.md');
  component('MarkdownEditor').onChange('latest');
  failSave();
  let deleted = false;
  await assert.rejects(component('FileTree').onMutate('folder', async () => {
    deleted = true;
    return null;
  }), /disk full/);
  assert.equal(deleted, false);
  assert.equal(component('MarkdownEditor').content, 'latest');
});

test('theme comparison uses the current draft without saving or changing it', async () => {
  const { component, files } = editorHarness();
  await component('FileTree').onSelectFile('folder/a.md');
  component('MarkdownEditor').onChange('unsaved draft');
  component('Toolbar').onCompareToggle();
  assert.equal(component('ThemeComparePanel').filePath, 'folder/a.md');
  assert.equal(component('ThemeComparePanel').content, 'unsaved draft');
  component('ThemeComparePanel').onSelectionChange(['default', 'warm']);
  await component('FileTree').onSelectFile('folder/a.md');
  assert.equal(files.get('folder/a.md'), 'old');
  assert.equal(component('ThemeComparePanel').content, 'unsaved draft');
  component('Toolbar').onCompareToggle();
  assert.equal(component('ThemeComparePanel'), undefined);
  assert.equal(component('MarkdownEditor').content, 'unsaved draft');
  component('Toolbar').onCompareToggle();
  assert.deepEqual(component('ThemeComparePanel').selectedIds, ['default', 'warm']);
});

test('selecting another file while comparing keeps comparison open and updates its content', async () => {
  const { component, files } = editorHarness();
  component('Toolbar').onCompareToggle();
  assert.equal(component('ThemeComparePanel').filePath, null);
  await component('FileTree').onSelectFile('folder/a.md');
  await component('FileTree').onSelectFile('b.md');
  assert.equal(component('ThemeComparePanel').filePath, 'b.md');
  assert.equal(component('ThemeComparePanel').content, 'other');
  assert.equal(files.get('folder/a.md'), 'old');
  assert.equal(files.get('b.md'), 'other');
});

test('move a Markdown file into a nested folder and back to root without overwriting', async () => {
  const root = mockDirectory('origin');
  const keys = syncKeys('test-site');
  const navigator = {
    storage: { getDirectory: async () => root },
    locks: { request: async (_, action) => action() },
  };
  const opfs = load('src/storage/opfsFs.ts', { './syncStorageKeys': keys }, { navigator, DOMException });
  const constants = { FILES_DIR: 'files', THEMES_DIR: '.themes' };
  const utils = load('src/storage/pathUtils.ts', { '../types/type': constants });
  const service = load('src/storage/fileTreeService.ts', {
    '../sync/journal': { journalLocal: async (_, __, run) => run() },
    './opfsFs': opfs, './pathUtils': utils, '../types/type': constants,
  });
  await opfs.writeTextFile('files/稿件.md', 'latest text');
  await opfs.writeTextFile('files/归档/子夹/稿件.md', 'existing');
  await assert.rejects(service.moveFileToFolder('稿件.md', '归档/子夹'), /未覆盖/);
  assert.equal(await opfs.readTextFile('files/稿件.md'), 'latest text');
  assert.equal(await opfs.readTextFile('files/归档/子夹/稿件.md'), 'existing');
  await assert.rejects(service.moveFileToFolder('稿件.md', '不存在'), { name: 'NotFoundError' });
  await assert.rejects(service.moveFileToFolder('稿件.md', '..'), /文件路径无效/);
  await opfs.deleteFile('files/归档/子夹/稿件.md');
  assert.equal(await service.moveFileToFolder('稿件.md', '归档/子夹'), '归档/子夹/稿件.md');
  assert.equal(await opfs.readTextFile('files/稿件.md'), null);
  assert.equal(await opfs.readTextFile('files/归档/子夹/稿件.md'), 'latest text');
  assert.equal(await service.moveFileToFolder('归档/子夹/稿件.md', null), '稿件.md');
  assert.equal(await opfs.readTextFile('files/归档/子夹/稿件.md'), null);
  assert.equal(await opfs.readTextFile('files/稿件.md'), 'latest text');
});

test('a failed destination write leaves the source intact and cleans up the partial file', async () => {
  const root = mockDirectory('origin');
  const navigator = {
    storage: { getDirectory: async () => root },
    locks: { request: async (_, action) => action() },
  };
  const opfs = load('src/storage/opfsFs.ts', { './syncStorageKeys': syncKeys() }, { navigator, DOMException });
  await opfs.writeTextFile('files/note.md', 'original');
  await opfs.createDirectory('files/target');
  const entry = await (await (await opfs.getAppRootDir()).getDirectoryHandle('files')).getDirectoryHandle('target');
  const openFile = entry.getFileHandle;
  entry.getFileHandle = async (name, opts) => {
    const file = await openFile(name, opts);
    file.createWritable = async () => ({
      write: async () => { throw new Error('disk full'); },
      close: async () => {}, abort: async () => {},
    });
    return file;
  };
  await assert.rejects(opfs.moveFileEntry('files/note.md', 'files/target/note.md'), /disk full/);
  assert.equal(await opfs.readTextFile('files/note.md'), 'original');
  assert.equal(await opfs.readTextFile('files/target/note.md'), null);
});

test('moving an open document sends pending edits to the destination and updates the active path', async () => {
  const { component, files } = editorHarness();
  await component('FileTree').onSelectFile('folder/a.md');
  component('MarkdownEditor').onChange('pending edits');
  await component('FileTree').onMutate('folder/a.md', async () => {
    assert.equal(files.get('folder/a.md'), 'pending edits');
    files.set('target/a.md', files.get('folder/a.md'));
    files.delete('folder/a.md');
    return 'target/a.md';
  });
  assert.equal(component('MarkdownEditor').currentFilePath, 'target/a.md');
  assert.equal(component('MarkdownEditor').content, 'pending edits');
  assert.equal(files.has('folder/a.md'), false);
});

function journalFor(localStorage, instance) {
  return load('src/sync/journal.ts', { '../storage/syncStorageKeys': syncKeys(instance) }, { localStorage, DOMException });
}

test('journal isolates site history, preserves move paths, and keeps credentials out of storage and copies', async () => {
  const localStorage = storage();
  const journal = journalFor(localStorage);
  const other = journalFor(localStorage, 'mark-zh');
  await journal.journalLocal('移动文件', 'note.md', async () => {}, 'folder/note.md');
  const log = other.startJournal('手动增量推送', { ...cfg, token: 'secret-example-token' });
  log.add(other.safeFailure(Object.assign(new Error('secret-example-token'), { status: 403 })));
  log.finish('失败', '无文件写入');
  const move = journalFor(localStorage).readJournal();
  assert.equal(move.length, 1);
  assert.match(journal.journalText(move[0]), /note.md → folder\/note.md/);
  assert.equal(other.readJournal().length, 1);
  assert.match(other.journalText(other.readJournal()[0]), /403/);
  assert.doesNotMatch(other.journalText(other.readJournal()[0]), /secret-example-token/);
  assert.doesNotMatch(localStorage.getItem(syncKeys('mark-zh').syncStorageKey('activity-journal:v1')), /secret-example-token/);
});

test('read-only comparison distinguishes both sides and leaves saved documents and baseline untouched', async () => {
  const localStorage = storage();
  const journal = journalFor(localStorage);
  const baselines = load('src/storage/syncBaseline.ts', { './syncStorageKeys': syncKeys() }, { localStorage });
  baselines.updateFileBaseline('change.md', 'previous', cfg);
  const remote = (p, sha) => ({localPath: p, repoPath: '.markmuse/files/' + p, sha});
  let scanned = false;
  const checker = load('src/sync/storageComparison.ts', {
    '../storage/syncBaseline': baselines, './journal': journal,
    '../storage/pathUtils': { toLogicalPath: p => p.slice(6) },
    './gitSha': { gitBlobSha1: async text => text },
    '../storage/opfsFs': {
      listAllEntries: async () => ['same.md', 'change.md', 'new.md'].map(p => ({ path: 'files/' + p, isDirectory: false })),
      readTextFile: async path => ({ 'files/same.md': 'same', 'files/change.md': 'edited', 'files/new.md': 'dummy example body' })[path],
    },
    './githubClient': { GitHubClient: class { async listMarkMuseFiles(strict) {
      scanned = strict;
      return [remote('same.md', 'same'), remote('change.md', 'previous'), remote('old.md', 'old')];
    } } },
  });
  await checker.inspectStorage(cfg);
  assert.equal(scanned, true);
  const text = journal.journalText(journal.readJournal()[0]);
  assert.match(text, /一致 1 · 仅本地 1 · 仅远程 1 · 内容不同 1/);
  assert.match(text, /本地有变更/);
  assert.match(text, /\.markmuse\/files\/old.md/);
  assert.doesNotMatch(text, /dummy example body/);
  assert.equal(baselines.getFileBaseline('change.md', cfg), 'previous');
});

test('clear journal deletes all entries for only the active instance and can record again', async () => {
  const localStorage = storage();
  const original = journalFor(localStorage);
  const named = journalFor(localStorage, 'mark-zh');
  const keys = syncKeys('mark-zh');
  localStorage.setItem(keys.syncStorageKey('settings'), 'keep settings');
  await original.journalLocal('新建文件', 'original.md', async () => {});
  await named.journalLocal('新建文件', 'first.md', async () => {});
  await named.journalLocal('移动文件', 'first.md', async () => {}, 'folder/first.md');
  assert.equal(named.clearJournal(), true);
  assert.equal(named.readJournal().length, 0);
  assert.equal(journalFor(localStorage, 'mark-zh').readJournal().length, 0);
  assert.equal(original.readJournal().length, 1);
  assert.equal(localStorage.getItem(keys.syncStorageKey('settings')), 'keep settings');
  await named.journalLocal('新建文件', 'after.md', async () => {});
  assert.equal(named.readJournal().length, 1);
  assert.match(named.readJournal()[0].summary, /after\.md/);
});

test('clear journal reports when storage refuses deletion without discarding existing logs', async () => {
  const localStorage = storage();
  const journal = journalFor(localStorage, 'mark-zh');
  await journal.journalLocal('新建文件', 'keep.md', async () => {});
  localStorage.removeItem = () => { throw new Error('Storage denied'); };
  assert.equal(journal.clearJournal(), false);
  assert.equal(journal.readJournal().length, 1);
});

function batchHarness() {
  const root = mockDirectory('origin');
  const locks = [];
  let syncing = false;
  const navigator = {
    storage: { getDirectory: async () => root },
    locks: { request: async (name, options, callback) => {
      locks.push(name);
      return typeof options === 'function' ? options() : callback(syncing ? null : { name });
    } },
  };
  const opfs = load('src/storage/opfsFs.ts', { './syncStorageKeys': syncKeys() }, { navigator, DOMException });
  return { opfs, locks, setSyncing: () => { syncing = true; } };
}

test('mixed batch moves nested and empty folders intact; parent covers selected child; stale save cannot recreate old path', async () => {
  const { opfs } = batchHarness();
  await opfs.writeTextFile('files/folder/nested/稿件.md', 'nested');
  await opfs.createDirectory('files/folder/empty');
  await opfs.writeTextFile('files/other.md', 'misc');
  await opfs.createDirectory('files/target');
  const result = await opfs.moveSelected(['folder/nested/稿件.md', 'folder', 'other.md'], 'target');
  assert.equal(result.failed.length, 0);
  assert.equal(result.changed.length, 2);
  assert.equal(await opfs.readTextFile('files/target/folder/nested/稿件.md'), 'nested');
  assert.equal(await opfs.readTextFile('files/target/other.md'), 'misc');
  assert.equal(await opfs.readTextFile('files/folder/nested/稿件.md'), null);
  assert.ok((await opfs.listAllEntries()).some(item => item.path === 'files/target/folder/empty' && item.isDirectory));
  await assert.rejects(opfs.writeTextFile('files/target/other.md', 'wrong', 'new'), /已存在/);
  assert.equal(await opfs.readTextFile('files/target/other.md'), 'misc');
  await assert.rejects(opfs.writeTextFile('files/other.md', 'stale', 'existing'), { name: 'NotFoundError' });
  await assert.rejects(opfs.moveSelected(['target'], 'target/folder/empty'), /自身/);
});

test('move preflight rejects existing targets, same-name selections, missing sources and bad paths with no changes', async () => {
  const { opfs } = batchHarness();
  for (const path of ['left/a.md', 'right/a.md', 'target/a.md', 'b.md']) await opfs.writeTextFile('files/' + path, path);
  await assert.rejects(opfs.moveSelected(['b.md', 'left/a.md'], 'target'), /同名/);
  assert.equal(await opfs.readTextFile('files/target/b.md'), null);
  assert.equal(await opfs.readTextFile('files/target/a.md'), 'target/a.md');
  await opfs.deleteFile('files/target/a.md');
  await assert.rejects(opfs.moveSelected(['left/a.md', 'right/a.md'], 'target'), /同名/);
  await assert.rejects(opfs.deleteSelected(['b.md', 'missing.md']), /找不到/);
  await assert.rejects(opfs.moveSelected(['../b.md'], 'target'), /路径无效/);
  assert.equal(await opfs.readTextFile('files/b.md'), 'b.md');
});

test('second copy fails: whole batch leaves originals and removes partial destinations', async () => {
  const { opfs } = batchHarness();
  await opfs.writeTextFile('files/a.md', 'first');
  await opfs.writeTextFile('files/b.md', 'second');
  await opfs.createDirectory('files/target');
  const files = await (await opfs.getAppRootDir()).getDirectoryHandle('files');
  const target = await files.getDirectoryHandle('target');
  const open = target.getFileHandle;
  target.getFileHandle = async (name, options) => {
    const handle = await open(name, options);
    if (name === 'b.md') handle.createWritable = async () => ({
      write: async () => { throw new Error('quota'); }, abort: async () => {},
    });
    return handle;
  };
  await assert.rejects(opfs.moveSelected(['a.md', 'b.md'], 'target'), /原位置未删/);
  assert.equal(await opfs.readTextFile('files/a.md'), 'first');
  assert.equal(await opfs.readTextFile('files/b.md'), 'second');
  assert.equal((await opfs.listDirectory('files/target')).length, 0);
});

test('partial source removal keeps a verified destination; delete deduplicates folders and leaves unrelated files', async () => {
  const { opfs, setSyncing } = batchHarness();
  await opfs.writeTextFile('files/a.md', 'first');
  await opfs.writeTextFile('files/folder/b.md', 'second');
  await opfs.createDirectory('files/target');
  const files = await (await opfs.getAppRootDir()).getDirectoryHandle('files');
  const remove = files.removeEntry;
  files.removeEntry = async (name, options) => {
    if (name === 'a.md') throw new Error('busy');
    return remove(name, options);
  };
  const moved = await opfs.moveSelected(['a.md', 'folder'], 'target');
  assert.equal(moved.changed.length, 1);
  assert.equal(moved.failed.length, 1);
  assert.equal(await opfs.readTextFile('files/a.md'), 'first');
  assert.equal(await opfs.readTextFile('files/target/a.md'), 'first');
  const deleted = await opfs.deleteSelected(['target/folder/b.md', 'target/folder']);
  assert.equal(deleted.changed.length, 1);
  assert.equal(await opfs.readTextFile('files/target/folder/b.md'), null);
  setSyncing();
  await assert.rejects(opfs.deleteSelected(['target/a.md']), /正在同步/);
  assert.equal(await opfs.readTextFile('files/target/a.md'), 'first');
});

test('EditorPage flushes and follows a draft when its parent folder moves in a batch and closes it when deleted', async () => {
  const { component, files } = editorHarness();
  await component('FileTree').onSelectFile('folder/a.md');
  component('MarkdownEditor').onChange('not yet saved');
  await component('FileTree').onBatchMutate(async () => {
    assert.equal(files.get('folder/a.md'), 'not yet saved');
    files.set('target/folder/a.md', files.get('folder/a.md'));
    files.delete('folder/a.md');
    return { changed: [{ from: 'folder', to: 'target/folder' }], failed: [] };
  });
  assert.equal(component('MarkdownEditor').currentFilePath, 'target/folder/a.md');
  assert.equal(component('MarkdownEditor').content, 'not yet saved');
  await component('FileTree').onBatchMutate(async () => {
    files.delete('target/folder/a.md');
    return { changed: [{ from: 'target/folder', to: null }], failed: [] };
  });
  assert.equal(component('MarkdownEditor'), undefined);
});
