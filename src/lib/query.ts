import { Effect } from "effect";

import { backend } from "./backend";
import { ConnectionForm, FilterForm, Query, ValidationError } from "./model";

export interface QuerySpec {
  readonly from: number;
  readonly until: number;
  readonly disk: boolean;
  readonly domain: string;
  readonly clientIp: string;
  readonly clientName: string;
  readonly upstream: string;
  readonly type: string;
  readonly status: string;
  readonly reply: string;
  readonly dnssec: string;
}

export const baseUrl = (form: ConnectionForm) =>
  Effect.try({
    try: () => {
      const raw = form.host.includes("://") ? form.host : `${form.scheme}://${form.host}`;
      const url = new URL(raw);
      const port = form.port.trim();
      // Assigning an invalid port to a URL is silently ignored.
      if (port !== "" && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65_535))
        throw new Error("Invalid port");
      if (port !== "") url.port = port;
      url.search = "";
      url.hash = "";
      url.pathname = url.pathname.replace(/\/(?:api|admin)(?:\/.*)?$/, "").replace(/\/$/, "");
      return url.toString().replace(/\/$/, "");
    },
    catch: () =>
      new ValidationError({
        message: "Enter a valid Pi-hole IP, domain, or URL, and a port from 1 to 65535",
      }),
  });

export const toQuerySpec = (form: FilterForm) =>
  backend<QuerySpec>({ op: "spec", filters: form }).pipe(
    Effect.map((spec) => ({ ...form, ...spec })),
  );

const textFilters = [
  "domain",
  "clientIp",
  "clientName",
  "upstream",
  "type",
  "status",
  "reply",
  "dnssec",
] as const;

export const needsHeavyQueryConfirmation = (spec: QuerySpec) =>
  spec.until - spec.from > 48 * 60 * 60 && textFilters.every((key) => spec[key].trim() === "");

export const defaultFilename = (spec: QuerySpec, extension = "csv") => {
  const iso = (seconds: number) => new Date(seconds * 1000).toISOString().replace(/[:.]/g, "-");
  const suffix = textFilters.flatMap((key) =>
    spec[key].trim() === "" ? [] : [`${key}-${spec[key].replace(/[^a-z0-9*.-]+/gi, "_")}`],
  );
  return [`pihole`, iso(spec.from), iso(spec.until), ...suffix].join("_") + `.${extension}`;
};

export type ResultSort = "time-desc" | "time-asc" | "domain" | "client" | "status";

export const searchAndSortQueries = (
  rows: ReadonlyArray<Query>,
  search: string,
  sort: ResultSort,
) => {
  const needle = search.trim().toLocaleLowerCase();
  const filtered =
    needle === ""
      ? [...rows]
      : rows.filter((row) =>
          [
            row.domain,
            row.client.ip,
            row.client.name,
            row.type,
            row.status,
            row.reply.type,
            row.upstream,
            row.dnssec,
          ].some((value) => value?.toLocaleLowerCase().includes(needle)),
        );
  const text = (value: string | null) => value ?? "";
  filtered.sort((left, right) => {
    switch (sort) {
      case "time-asc":
        return left.time - right.time;
      case "domain":
        return left.domain.localeCompare(right.domain) || right.time - left.time;
      case "client":
        return text(left.client.name ?? left.client.ip).localeCompare(
          text(right.client.name ?? right.client.ip),
        );
      case "status":
        return text(left.status).localeCompare(text(right.status)) || right.time - left.time;
      case "time-desc":
        return right.time - left.time;
    }
  });
  return filtered;
};

export type RefinableField = "domain" | "clientIp" | "clientName" | "upstream" | "type" | "status";

export const refineFiltersFromQuery = (
  filters: FilterForm,
  row: Query,
  field: RefinableField,
): FilterForm => ({
  ...filters,
  [field]:
    field === "domain"
      ? row.domain
      : field === "clientIp"
        ? row.client.ip
        : field === "clientName"
          ? (row.client.name ?? "")
          : field === "upstream"
            ? (row.upstream ?? "")
            : field === "type"
              ? row.type
              : (row.status ?? ""),
});
