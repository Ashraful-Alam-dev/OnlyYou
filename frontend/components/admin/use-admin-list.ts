"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Page, SortOrder } from "@/lib/admin";
import { api, errorText } from "@/lib/client-api";

export type ListConfig = {
  /** Api path without the query, e.g. "/admin/users". */
  path: string;
  defaultSort: string;
  defaultOrder?: SortOrder;
  defaultPageSize?: number;
  /** Filter name → default value ("" = not sent). Keep this object at module level (stable). */
  filters?: Record<string, string>;
};

type Result<T> = { key: string; page?: Page<T>; error?: string };

export type AdminList<T> = ReturnType<typeof useAdminList<T>>;

/** Writes to the address bar without a server round trip; Next syncs useSearchParams with it. */
function patchUrl(patch: Record<string, string | number | null>) {
  const next = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === "") next.delete(k);
    else next.set(k, String(v));
  }
  const qs = next.toString();
  window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname);
}

/**
 * One server-side paged, sorted and filtered admin list. Page, size, sort and filters live in the
 * URL (shareable, survives reload); the rows of the last answer stay visible while the next loads.
 */
export function useAdminList<T>(cfg: ListConfig) {
  const params = useSearchParams();
  const defaultOrder = cfg.defaultOrder ?? "desc";

  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Number(params.get("pageSize")) || (cfg.defaultPageSize ?? 20);
  const sort = params.get("sort") ?? cfg.defaultSort;
  const rawOrder = params.get("order");
  const order: SortOrder = rawOrder === "asc" || rawOrder === "desc" ? rawOrder : defaultOrder;
  const filters = useMemo(
    () => Object.fromEntries(Object.entries(cfg.filters ?? {}).map(([k, d]) => [k, params.get(k) ?? d])),
    [params, cfg.filters],
  );

  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sort, order });
  for (const [k, v] of Object.entries(filters)) if (v) query.set(k, v);
  const path = `${cfg.path}?${query}`;

  const [reloads, setReloads] = useState(0);
  const key = `${path}#${reloads}`;
  const [result, setResult] = useState<Result<T>>({ key: "" });

  useEffect(() => {
    let live = true;
    api<Page<T>>(path)
      .then((p) => live && setResult({ key, page: p }))
      .catch((err) => live && setResult({ key, error: errorText(err) }));
    return () => {
      live = false;
    };
  }, [path, key]);

  /** Put the row an action answered with in place of the old one. */
  const replaceItem = useCallback((match: (row: T) => boolean, next: T) => {
    setResult((r) => (r.page ? { ...r, page: { ...r.page, items: r.page.items.map((i) => (match(i) ? next : i)) } } : r));
  }, []);

  return {
    items: result.page?.items ?? [],
    total: result.page?.total ?? 0,
    error: result.key === key ? (result.error ?? null) : null,
    loading: result.key !== key,
    page,
    pageSize,
    sort,
    order,
    defaultSort: cfg.defaultSort,
    defaultOrder,
    filters,
    setPaging: (p: number, size: number) => patchUrl({ page: p === 1 ? null : p, pageSize: size }),
    setSort: (s: string, o: SortOrder) => patchUrl({ sort: s, order: o, page: null }),
    /** A new filter always starts again from page 1. */
    setFilter: (name: string, value: string) => patchUrl({ [name]: value, page: null }),
    reload: () => setReloads((n) => n + 1),
    replaceItem,
  };
}
