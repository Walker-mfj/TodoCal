"use client";
import { Alert } from "../../../shared/components/alert/alert";
import { Button } from "../../../shared/components/button/button";
import { type ReactNode, useState } from "react";
import { useSession } from "../../../features/auth";
import { SettingsForm } from "../../../features/settings";
import { ContentCard } from "../../../shared/components/contentCard/contentCard";
import { errorMessage } from "../../../shared/api/apiClient";
import { browserCompatibleTimezone } from "../../../shared/utils/timezone";
import { WorkspaceMain } from "../workspaceLayout/workspaceLayout";

// Keep date-dependent hooks unmounted until the browser can use the account zone.
export function TimezoneGate({ children }: { children: ReactNode }) {
  const { session, connected, execute, read, refresh, logout } = useSession();
  const [error, setError] = useState("");
  if (!session) return null;
  try {
    browserCompatibleTimezone(session.settings.timezone);
    return children;
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  return (
    <WorkspaceMain page="settings">
      <ContentCard>
        <h1>This browser does not support your timezone</h1>
        <p>
          Your account uses {session.settings.timezone}. Update your browser, or
          choose a supported timezone in Settings below. Changing it updates
          your account on all devices.
        </p>
        <Button
          onClick={() => void logout().catch((e) => setError(errorMessage(e)))}
        >
          Sign out
        </Button>
        {error && (
          <Alert tone="error" variant="plain" role="alert">
            {error}
          </Alert>
        )}
      </ContentCard>
      <SettingsForm
        owner={session.user.id}
        settings={session.settings}
        read={read}
        execute={execute}
        refresh={refresh}
        disabled={!connected}
      />
    </WorkspaceMain>
  );
}
