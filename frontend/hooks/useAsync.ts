"use client";

import { useCallback, useEffect, useState, type DependencyList } from "react";

import { isAbortError } from "@/lib/api";
import { translateForLocale } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n/locales";

export interface AsyncResult<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** Small data-fetching helper with abort support and an explicit retry action. */
export function useAsync<T>(loader: (signal: AbortSignal) => Promise<T>, deps: DependencyList): AsyncResult<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    loader(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || isAbortError(reason)) return;
        setData(null);
        setError(
          reason instanceof Error && reason.message
            ? reason.message
            : translateForLocale(getLocale(), "errors.somethingWrong"),
        );
        setLoading(false);
      });

    return () => controller.abort();
    // The caller owns the dependency list; loader is recreated every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);
  return { data, error, loading, reload };
}
