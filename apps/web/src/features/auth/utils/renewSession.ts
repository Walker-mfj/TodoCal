import { createAuthClient } from "@digitalhome/auth-client";
import { apiFetch } from "../../../shared/api/apiClient";
import type { Session } from "../types/sessionTypes";
export const auth = createAuthClient<Session>(apiFetch);
export const { startSessionRestore, restoreSession, renewSession } = auth;
