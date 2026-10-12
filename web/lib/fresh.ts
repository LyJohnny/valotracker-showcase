// What each tab last loaded, kept for the life of the page. Tabs unmount when you leave them,
// so without this every switch back is a fresh request and a loading state, seconds apart.
const memory = new Map<string, { at: number; data: unknown }>();

export function remember(key: string, data: unknown) {
  memory.set(key, { at: Date.now(), data });
}

/** The remembered value when it is younger than `maxAge` ms, else null. */
export function recall<T>(key: string, maxAge: number): T | null {
  const hit = memory.get(key);
  return hit && Date.now() - hit.at < maxAge ? (hit.data as T) : null;
}

/**
 * The remembered value whatever its age, for a tab's first paint: showing what was there a
 * moment ago beats an empty screen that fills in a frame later and looks like a reload.
 */
export function peek<T>(key: string): T | null {
  return (memory.get(key)?.data as T | undefined) ?? null;
}

export function forget() {
  memory.clear();
}
