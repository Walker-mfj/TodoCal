export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "",
  ) {
    super(message);
  }
}
export type RequestOptions = {
  method?: string;
  body?: unknown;
  csrf?: string | undefined;
  key?: string;
  signal?: AbortSignal;
  owner?: string | undefined;
  onResponse?: (response: Response) => void;
};

export type Execute<Options extends RequestOptions = RequestOptions> = <
  T = unknown,
>(
  path: string,
  options?: Options,
) => Promise<T>;

type ApiClientOptions = {
  basePath: string;
  accountChangedMessage?: string;
};

function assertLocalPath(path: string) {
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    /[\\\r\n\t]/.test(path)
  ) {
    throw new TypeError(
      "Expected a same-origin path starting with a single slash.",
    );
  }
}

export function createApiClient({
  basePath,
  accountChangedMessage = "The signed-in account changed.",
}: ApiClientOptions): Execute {
  assertLocalPath(basePath);
  if (/[?#]/.test(basePath)) {
    throw new TypeError(
      "The API base path cannot contain a query or fragment.",
    );
  }
  const prefix = basePath.replace(/\/$/, "");
  return async function request<T>(
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    assertLocalPath(path);
    const response = await fetch(prefix + path, {
      method: options.method || "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal ?? null,
      headers: {
        "Content-Type": "application/json",
        ...(options.csrf ? { "X-CSRF-Token": options.csrf } : {}),
        ...(options.key ? { "Idempotency-Key": options.key } : {}),
      },
      body: options.body === undefined ? null : JSON.stringify(options.body),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new ApiError(
        response.status,
        data?.error?.message || `Request failed (${response.status})`,
        data?.error?.code,
      );
    }
    if (
      options.owner &&
      response.headers.get("X-Account-ID") !== options.owner
    ) {
      throw new ApiError(401, accountChangedMessage, "account_changed");
    }
    options.onResponse?.(response);
    if (response.status === 204) return undefined as T;
    return response.json();
  };
}
