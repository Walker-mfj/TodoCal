import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { subscribeToFocusAndVisibility } from "@digitalhome/utils/focusAndVisibility";
import { handleBackgroundTask } from "@digitalhome/utils/handleBackgroundTask";

export function useFrontendVersion() {
  const current = process.env["NEXT_PUBLIC_BUILD_ID"];
  const { data, refetch } = useQuery({
    queryKey: ["frontend-version"],
    enabled: false,
    retry: false,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/version.json", {
        cache: "no-cache",
        signal,
      });
      if (!response.ok) throw new Error("Frontend version unavailable");
      const manifest = await response.json();
      if (typeof manifest?.buildId !== "string" || !manifest.buildId.trim()) {
        throw new Error("Invalid frontend version");
      }
      return manifest.buildId as string;
    },
  });

  useEffect(() => {
    if (!current) return;
    function check() {
      if (document.visibilityState === "visible") {
        handleBackgroundTask(refetch({ cancelRefetch: false }));
      }
    }
    const unsubscribe = subscribeToFocusAndVisibility(check);
    check();
    return unsubscribe;
  }, [current, refetch]);
  return Boolean(current && data && data !== current);
}
