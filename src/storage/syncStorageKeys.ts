// The default build keeps the original keys. An explicitly named build never
// falls back to those keys or its OPFS directory.
const instance = import.meta.env.VITE_MARKMUSE_INSTANCE?.trim();

if (instance && (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(instance) || instance === 'markmuse')) {
  throw new Error('VITE_MARKMUSE_INSTANCE must be a distinct lowercase site identifier');
}

// A delimiter absent from legacy keys prevents conflicts between namespaces.
const prefix = instance ? `markmuse-instance:${instance}:` : 'markmuse-';

export const DEFAULT_AUTO_SYNC_INTERVAL = instance ? 0 : 30;
export const IS_NAMED_INSTANCE = Boolean(instance);
export const OPFS_ROOT_NAME = instance ? 'markmuse-instance-' + instance : 'markmuse';

export function syncStorageKey(key: string): string {
  return prefix + key;
}
