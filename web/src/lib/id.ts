const STORAGE_KEY = 'hothat_ephemeral_cid';

/**
 * Generates or retrieves a cryptographically random tab-scoped ephemeral ID.
 * Uses sessionStorage (not localStorage/cookies) so closing the tab wipes identity.
 */
export function getOrCreateTabClientId(): string {
  try {
    const existing = window.sessionStorage.getItem(STORAGE_KEY);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) {
      return existing;
    }
    const fresh = crypto.randomUUID();
    window.sessionStorage.setItem(STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return crypto.randomUUID();
  }
}
