export const appState = {
  user: null,
  currentRoute: '/',
  listeners: new Set(),
};

export function setState(patch) {
  Object.assign(appState, patch);
  for (const fn of appState.listeners) {
    fn(appState);
  }
}

export function subscribeState(fn) {
  appState.listeners.add(fn);
  return () => appState.listeners.delete(fn);
}
