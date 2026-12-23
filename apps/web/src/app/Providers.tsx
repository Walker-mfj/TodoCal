"use client";
import type { ReactNode } from "react";
import { QueryProvider } from "../shared/components/QueryProvider";
import { AppDialogProvider } from "@digitalhome/ui/AppDialog";
import { SessionProvider } from "../features/auth";
export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <AppDialogProvider>
        <SessionProvider>{children}</SessionProvider>
      </AppDialogProvider>
    </QueryProvider>
  );
}
