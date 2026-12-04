import { useEffect, useRef, useSyncExternalStore } from "react";

// Whether the screen has room for a breakdown card's full By Category list:
// the `sm` width (640px) at which the boards grow their stat columns. A phone
// held upright is under it; turned sideways (or on a laptop) it's over.
const QUERY = "(min-width: 640px)";

const subscribe = (cb) => {
  const mq = window.matchMedia?.(QUERY);
  mq?.addEventListener?.("change", cb);
  return () => mq?.removeEventListener?.("change", cb);
};
const getSnapshot = () => !!window.matchMedia?.(QUERY).matches;
const getServerSnapshot = () => false;

export function useWide() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// The breakdown's Basic / By Category: By Category when the screen is wide,
// Basic when it's narrow. A tap on the toggle wins until the screen changes
// width (the phone is turned), which hands the choice back to the screen:
// `onTurn` is called then, for the caller to drop its tapped view.
export function useAutoView(onTurn) {
  const wide = useWide();
  const prev = useRef(wide);
  const onTurnRef = useRef(onTurn);
  onTurnRef.current = onTurn;
  useEffect(() => {
    if (prev.current === wide) return;
    prev.current = wide;
    onTurnRef.current?.();
  }, [wide]);
  return wide ? "detail" : "basic";
}
