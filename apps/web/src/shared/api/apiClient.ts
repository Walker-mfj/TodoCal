import {
  ApiError,
  createApiClient,
  type Execute as ClientExecute,
  type RequestOptions as ClientRequestOptions,
} from "@digitalhome/api-client";

export { ApiError };

export type RequestOptions = ClientRequestOptions & {
  // Durable mutation settlement publishes its response independently of refetch.
  backgroundInvalidation?: boolean;
};

export type Execute = ClientExecute<RequestOptions>;

export const apiFetch = createApiClient({
  basePath: "/api/v1",
  accountChangedMessage:
    "The signed-in account changed. Refreshing your workspace.",
});

export function isDefinitiveRejection(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 401
  );
}
export function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === "undo_expired") return error.message;
    if (error.status === 401)
      return "Your session expired. Sign in to resume your draft.";
    if (error.status === 409)
      return "This item changed elsewhere. Reload the latest version before saving. Your draft is kept.";
    if (error.status === 422) return `Check your input: ${error.message}`;
    return error.message;
  }
  return error instanceof TypeError
    ? "Connection lost. Your changes are kept. Reconnect and retry."
    : error instanceof Error
      ? error.message
      : "Unable to save. Please try again.";
}
