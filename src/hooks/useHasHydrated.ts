import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/** False during server rendering and hydration, true once the client has taken over. */
export function useHasHydrated() {
  return useSyncExternalStore(subscribe, () => true, () => false);
}
