export function observeOfflineApp(
  script: URL,
  onState: (ready: boolean, waiting: ServiceWorker | null) => void,
): () => void {
  if (!("serviceWorker" in navigator)) return () => {};
  const stop = new AbortController();
  const options = { signal: stop.signal };
  const container = navigator.serviceWorker;

  void container
    .register(script, { type: "module" })
    .then((registration) => {
      if (stop.signal.aborted) return;
      const sync = () => onState(registration.active?.state === "activated", registration.waiting);
      const track = (worker: ServiceWorker | null) =>
        worker?.addEventListener("statechange", sync, options);
      track(registration.installing);
      track(registration.active);
      registration.addEventListener("updatefound", () => track(registration.installing), options);
      container.addEventListener("controllerchange", sync, options);
      window.addEventListener("online", () => void registration.update().catch(sync), options);
      sync();
    })
    .catch(() => {
      if (!stop.signal.aborted) onState(false, null);
    });

  return () => stop.abort();
}

export async function activateOfflineUpdate(worker: ServiceWorker) {
  if (worker.state === "activated") return;
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const sync = () => {
        if (worker.state === "activated") resolve();
        if (worker.state === "redundant") reject(new Error("Update was replaced"));
      };
      timer = setTimeout(() => reject(new Error("Update activation timed out")), 15_000);
      worker.addEventListener("statechange", sync, { signal: stop.signal });
      sync();
      if (worker.state === "installed") worker.postMessage("activate-saved-update");
    });
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}
