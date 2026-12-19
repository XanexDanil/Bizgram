export function getProfileStorageKey(namespace: string, accountId: string): string {
  return `${namespace}:${accountId}`;
}

export function loadProfileData<T>(namespace: string, accountId: string): T | null {
  if (!accountId) return null;
  try {
    const raw = localStorage.getItem(getProfileStorageKey(namespace, accountId));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch (err) {
    console.warn(`[storage] Failed to parse "${namespace}" for ${accountId}:`, err);
    return null;
  }
}

export function saveProfileData<T>(namespace: string, accountId: string, data: T): void {
  if (!accountId) return;
  try {
    localStorage.setItem(getProfileStorageKey(namespace, accountId), JSON.stringify(data));
  } catch (err) {
    console.error(`[storage] Failed to save "${namespace}" for ${accountId}:`, err);
  }
}

export function removeProfileData(namespace: string, accountId: string): void {
  if (!accountId) return;
  localStorage.removeItem(getProfileStorageKey(namespace, accountId));
}
