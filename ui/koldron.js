// Talking to Koldron (addons/addons.md): calls answered once, and the context the app sends when it changes.
let next = 0;
const waiting = new Map();
const contextHandlers = [];

addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.koldron !== 1) return;
  const { id, ok, result, error, event: kind, context } = event.data;
  if (kind === "context") return contextHandlers.forEach((handler) => handler(context));
  waiting.get(id)?.[ok ? 0 : 1](ok ? result : new Error(error));
  waiting.delete(id);
});

export function call(name, ...args) {
  return new Promise((resolve, reject) => {
    const id = ++next;
    waiting.set(id, [resolve, reject]);
    parent.postMessage({ koldron: 1, id, call: name, args }, "*");
  });
}

export function onContext(handler) {
  contextHandlers.push(handler);
}

/** Follows the app's light or dark theme (asked once, when the page opens). */
export async function useTheme() {
  document.documentElement.dataset.theme = await call("ui.theme").catch(() => "light");
}
