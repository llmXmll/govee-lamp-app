/**
 * Web: always on screen. The web RoomLamp gates its own paints with an IntersectionObserver
 * (RoomLamp.web.tsx), so cards need no measuring here.
 */
import { useRef, type ComponentRef, type RefObject } from 'react';
import type { View } from 'react-native';

type ViewNode = ComponentRef<typeof View>;

const noop = () => {};

export function useInViewport(): { ref: RefObject<ViewNode | null>; inView: boolean; onLayout: () => void } {
  const ref = useRef<ViewNode | null>(null);
  return { ref, inView: true, onLayout: noop };
}
