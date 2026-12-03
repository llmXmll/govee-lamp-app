/**
 * Which live cards are on screen (native). Scroll views emit a throttled pulse while they move;
 * each card re-measures itself on a pulse and checks its rect against the window. Pure: no React
 * Native imports, so it is testable on its own.
 */

export type Rect = { x: number; y: number; width: number; height: number };
export type WindowSize = { width: number; height: number };

/** Points beyond the window edge that still count as on screen, so a card starts just before it shows. */
export const VIEWPORT_MARGIN = 80;
/** At most one pulse per this many ms while a scroll view moves (plus one trailing pulse). */
export const PULSE_MS = 120;

/** A measured rect (window coordinates) that overlaps the window, grown by `margin` on every side. */
export function inWindow(rect: Rect, win: WindowSize, margin = VIEWPORT_MARGIN): boolean {
  if (!(rect.width > 0) || !(rect.height > 0)) return false;
  return rect.x + rect.width > -margin && rect.x < win.width + margin && rect.y + rect.height > -margin && rect.y < win.height + margin;
}

export function createScrollPulse(intervalMs = PULSE_MS) {
  const listeners = new Set<() => void>();
  let lastAt = -Infinity;
  let trailing: ReturnType<typeof setTimeout> | null = null;

  const fire = () => {
    lastAt = Date.now();
    for (const cb of [...listeners]) {
      try {
        cb();
      } catch {
        // one card's failed measure must not stop the others
      }
    }
  };

  return {
    /** Call from a scroll view's onScroll / scroll-end events. */
    emit(): void {
      const wait = lastAt + intervalMs - Date.now();
      if (wait <= 0) {
        fire();
      } else if (trailing === null) {
        trailing = setTimeout(() => {
          trailing = null;
          fire();
        }, wait);
      }
    },
    subscribe(cb: () => void): () => void {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}

export const scrollPulse = createScrollPulse();
