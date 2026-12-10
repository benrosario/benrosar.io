import { KEY } from './store.js';

const visitsKey = KEY + ':seen-builds';

// Remember each served build, including the silent first visit, so an offline revisit or rollback stays quiet.
export async function recordVisit(version, getStorage = () => globalThis.localStorage, locks = globalThis.navigator?.locks) {
  if (!version) return false;
  function record() {
    const storage = getStorage();
    const seen = JSON.parse(storage.getItem(visitsKey) || '[]');
    if (seen.includes(version)) return false;
    const returning = seen.length > 0 || storage.getItem(KEY) !== null;
    storage.setItem(visitsKey, JSON.stringify([...seen, version]));
    return returning;
  }
  try {
    return locks ? await locks.request(visitsKey, record) : record();
  } catch {
    return false;
  }
}
