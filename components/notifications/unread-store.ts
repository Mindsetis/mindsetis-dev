'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * The unread-notifications count shared by everything on screen that shows it — the header bell,
 * the avatar dot / sheet row on phones, the cabinet sidebar badge and the Notifications page. The
 * server renders each with the same initial value; after that whoever learns a fresher number
 * (the 60 s poll, a "mark as read" click, a list fetch) calls `setUnreadCount` and all of them
 * follow.
 */

let current: number | null = null;
const listeners = new Set<() => void>();

export function setUnreadCount(next: number) {
  const value = Math.max(0, next);
  if (value === current) return;
  current = value;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `initial` is what the server rendered. A new `initial` (after `router.refresh()`) wins over a
 * stale store value, since it was read after whatever changed.
 */
export function useUnreadCount(initial: number): number {
  useEffect(() => {
    setUnreadCount(initial);
  }, [initial]);
  return useSyncExternalStore(
    subscribe,
    () => current ?? initial,
    () => initial,
  );
}
