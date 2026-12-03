/**
 * Whether a view is on screen (native): measured in window coordinates on layout, on every scroll
 * pulse (lib/viewport's scrollPulse, emitted by Screen, ChipRow and the program setlist) and when the
 * window size changes. Live cards animate only while on screen; off-screen ones hold their still.
 * Starts true so a card that has not been measured yet behaves as before.
 */
import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Dimensions, type View } from 'react-native';

type ViewNode = ComponentRef<typeof View>;

import { inWindow, scrollPulse } from '@/lib/viewport';

export function useInViewport(): { ref: RefObject<ViewNode | null>; inView: boolean; onLayout: () => void } {
  const ref = useRef<ViewNode | null>(null);
  const [inView, setInView] = useState(true);

  const measure = useCallback(() => {
    const node = ref.current;
    if (!node || typeof node.measureInWindow !== 'function') return;
    node.measureInWindow((x, y, width, height) => {
      if (!(width > 0) || !(height > 0)) return; // not laid out (or hidden): keep the last answer
      setInView(inWindow({ x, y, width, height }, Dimensions.get('window')));
    });
  }, []);

  useEffect(() => {
    const off = scrollPulse.subscribe(measure);
    const dims = Dimensions.addEventListener('change', measure);
    return () => {
      off();
      dims.remove();
    };
  }, [measure]);

  return { ref, inView, onLayout: measure };
}
