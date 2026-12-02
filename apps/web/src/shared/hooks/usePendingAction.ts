"use client";
import { useState } from "react";

type PendingRequest = {
  key: string;
  promise: PromiseLike<unknown>;
};

export function usePendingAction() {
  const [requests, setRequests] = useState<PendingRequest[]>([]);
  async function run(key: string, action: () => unknown) {
    const result = action();
    if (!result || typeof (result as PromiseLike<unknown>).then !== "function")
      return;
    const request = { key, promise: result as PromiseLike<unknown> };
    setRequests((old) => [...old, request]);
    try {
      await request.promise;
    } finally {
      setRequests((old) => old.filter((item) => item !== request));
    }
  }
  return {
    isPending: (key: string) => requests.some((item) => item.key === key),
    run,
  };
}
