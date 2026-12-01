import { useEffect, useRef } from 'react';

function scrollableHeight() {
  return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
}

export function restoreViewport(position: string) {
  window.scrollTo({ top: scrollableHeight() * Number(position) / 1000, behavior: 'instant' });
}

export function ViewportRecovery({ position, enabled, onPosition }: {
  position: string;
  enabled: boolean;
  onPosition: (position: string) => void;
}) {
  const initialPosition = useRef(position);
  const capturePosition = useRef(onPosition);
  const ready = useRef(false);
  useEffect(() => { capturePosition.current = onPosition; }, [onPosition]);
  useEffect(() => {
    let guard: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      restoreViewport(initialPosition.current);
      guard = setTimeout(() => { ready.current = true; }, 120);
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(guard); };
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const capture = () => {
      if (!ready.current) return;
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        const height = scrollableHeight();
        const depth = height ? Math.round(window.scrollY * 1000 / height) : 0;
        capturePosition.current(String(Math.max(0, Math.min(1000, depth))));
      }, 220);
    };
    window.addEventListener('scroll', capture, { passive: true });
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('scroll', capture);
    };
  }, [enabled]);
  return null;
}
