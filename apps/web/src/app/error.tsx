"use client";
import { ErrorRecovery } from "./ErrorRecovery";
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <main>
      <h1>Something went wrong</h1>

      <ErrorRecovery error={error} reset={reset} />
    </main>
  );
}
