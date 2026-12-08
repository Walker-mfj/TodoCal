// Event listeners and effects cannot propagate a rejected promise to their caller.
export function handleBackgroundTask(task: void | Promise<unknown>) {
  if (!task) return;
  Promise.resolve(task).catch((error: unknown) => {
    if (typeof globalThis.reportError === "function")
      globalThis.reportError(error);
    else console.error(error);
  });
}
