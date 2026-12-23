// Both hidden and visible transitions are forwarded. Each consumer owns its refresh policy.
export function subscribeToFocusAndVisibility(onChange: () => void) {
  window.addEventListener("focus", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    document.removeEventListener("visibilitychange", onChange);
  };
}
