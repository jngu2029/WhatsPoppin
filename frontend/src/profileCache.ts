import { request } from "./api";
import type { Report } from "./data";

type ReportHistory = { reports: Report[]; total: number };
// The server censors the email before sending it.
type AccountDetails = { username: string; email: string };

export const emptySnapshot = { data: undefined, failed: false };
export const subscribeToNothing = () => () => {};
export const getEmptySnapshot = () => emptySnapshot;

export function createProfileResource<T>(load: () => Promise<T>, freshnessMs: number) {
  let snapshot: { data: T | undefined; failed: boolean } = emptySnapshot;
  let refreshAt = 0;
  let pending: Promise<void> | undefined;
  const listeners = new Set<() => void>();

  function refresh(invalidate = false): Promise<void> {
    if (!invalidate) {
      if (pending) return pending;
      if (Date.now() < refreshAt) return Promise.resolve();
    }

    function finish(next: typeof snapshot) {
      // A refresh after a report submission supersedes any older request.
      if (pending !== current) return;
      pending = undefined;
      refreshAt = Date.now() + freshnessMs;
      snapshot = next;
      for (const listener of listeners) listener();
    }

    const current = Promise.resolve().then(load).then(
      (data) => finish({ data, failed: false }),
      () => finish({ ...snapshot, failed: true }),
    );
    pending = current;
    return current;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh,
    refreshDelay: () => Math.max(0, refreshAt - Date.now()),
  };
}

export function createProfileCache(token: string) {
  return {
    role: createProfileResource<string | null>(async () => {
      const { role } = await request("/auth/role/", {}, token);
      return role ?? null;
    }, 60_000),
    details: createProfileResource<AccountDetails>(
      () => request("/auth/account/", {}, token),
      60_000,
    ),
    history: createProfileResource<ReportHistory>(
      () => request("/reports/mine/?include_total=1", {}, token),
      30_000,
    ),
  };
}

export type ProfileCache = ReturnType<typeof createProfileCache>;

export async function loadAccountData(token: string) {
  const profile = createProfileCache(token);
  const favorites: number[] = await request("/favorites/", {}, token);
  await profile.history.refresh();
  return { profile, favorites, mine: profile.history.getSnapshot().data?.reports ?? [] };
}
