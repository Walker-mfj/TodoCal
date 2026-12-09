import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { handleBackgroundTask } from "../../shared/utils/handleBackgroundTask";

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
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [current, refetch]);
  return Boolean(current && data && data !== current);
}
