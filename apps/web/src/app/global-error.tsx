"use client";
import { ErrorRecovery } from "./ErrorRecovery";
export default function GlobalError({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <h1>Unable to open TodoCal</h1>
        <ErrorRecovery error={error} reset={reset} />
      </body>
    </html>
  );
}
