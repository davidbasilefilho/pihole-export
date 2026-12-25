import { describe, expect, test } from "bun:test";
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BunFileSystem } from "@effect/platform-bun";
import { Effect } from "effect";

import { analyzeQueries } from "../src/lib/analytics";
import { parseHeadlessOptions } from "../src/lib/headless";
import type { FilterForm, Query } from "../src/lib/model";
import { loadPresets, savePresets, upsertPreset } from "../src/lib/presets";
import { refineFiltersFromQuery, searchAndSortQueries } from "../src/lib/query";
import { formatLocalDateTimeInput } from "../src/lib/time";

const makeQuery = (id: number, overrides: Partial<Query> = {}): Query => ({
  id,
  time: 1_700_000_000 + id,
  type: "A",
  domain: `host-${id}.example`,
  cname: null,
  status: "FORWARDED",
  client: { ip: `10.0.0.${id}`, name: id % 2 === 0 ? "desktop" : null },
  dnssec: "INSECURE",
  reply: { type: "IP", time: 2 },
  list_id: null,
  upstream: "1.1.1.1#53",
  ede: { code: 0, text: null },
  ...overrides,
});

const filters: FilterForm = {
  from: "2026-08-31 10:00:00",
  until: "2026-08-31 11:00:00",
  timezone: "UTC",
  disk: false,
  domain: "",
  clientIp: "",
  clientName: "",
  upstream: "",
  type: "",
  status: "",
  reply: "",
  dnssec: "",
};

describe("analytics", () => {
  test("computes blocked/allowed totals and ranked aggregates", () => {
    const rows = [
      makeQuery(1, { domain: "blocked.example", status: "GRAVITY" }),
      makeQuery(2, { domain: "allowed.example" }),
      makeQuery(3, { domain: "blocked.example", status: "REGEX" }),
    ];
    const analytics = analyzeQueries(rows);
    expect(analytics.blocked).toBe(2);
    expect(analytics.allowed).toBe(1);
    expect(analytics.blockedPercentage).toBeCloseTo(66.666, 2);
    expect(analytics.domains[0]).toMatchObject({ value: "blocked.example", count: 2 });
  });
});

describe("result workbench", () => {
  test("searches locally, sorts deterministically, and refines server filters", () => {
    const rows = [makeQuery(1), makeQuery(2, { domain: "zebra.example" })];
    expect(searchAndSortQueries(rows, "desktop", "time-desc").map((row) => row.id)).toEqual([2]);
    expect(searchAndSortQueries(rows, "", "domain").map((row) => row.domain)).toEqual([
      "host-1.example",
      "zebra.example",
    ]);
    expect(refineFiltersFromQuery(filters, rows[1]!, "domain").domain).toBe("zebra.example");
    expect(refineFiltersFromQuery(filters, rows[1]!, "clientIp").clientIp).toBe("10.0.0.2");
  });
});

describe("local timestamp input", () => {
  test("inserts separators and removes them naturally with backspace", () => {
    expect(formatLocalDateTimeInput("16")).toBe("16/");
    expect(formatLocalDateTimeInput("16", "16/")).toBe("1");
    expect(formatLocalDateTimeInput("30072026082")).toBe("30/07/2026 08:2");
    expect(formatLocalDateTimeInput("30/07/2026 08:", "30/07/2026 08:2")).toBe("30/07/2026 08");
    expect(formatLocalDateTimeInput("300720260")).toBe("30/07/2026 0");
    expect(formatLocalDateTimeInput("30/07/2026 ", "30/07/2026 0")).toBe("30/07/2026");
  });
});

describe("presets and headless boundaries", () => {
  // Windows has no POSIX mode, and links need a privilege there.
  test.skipIf(process.platform === "win32")(
    "saving replaces the file behind a link, private, and leaves nothing else",
    async () => {
      const directory = mkdtempSync(join(tmpdir(), "pihole-preset-test-"));
      const path = join(directory, "presets.json");
      try {
        const real = join(directory, "real.json");
        writeFileSync(real, "{}", { mode: 0o644 });
        symlinkSync(real, path);
        const presets = upsertPreset([], "Audit", { ...filters, domain: "example.com" });
        await Effect.runPromise(
          savePresets(path, presets).pipe(Effect.provide(BunFileSystem.layer)),
        );
        expect(lstatSync(path).isSymbolicLink()).toBeTrue();
        expect(statSync(real).mode & 0o777).toBe(0o600);
        expect(readdirSync(directory).sort()).toEqual(["presets.json", "real.json"]);
        const loaded = await Effect.runPromise(
          loadPresets(path).pipe(Effect.provide(BunFileSystem.layer)),
        );
        expect(loaded).toEqual(presets);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  test("parses headless automation without accepting secret command flags", async () => {
    const options = await Effect.runPromise(
      parseHeadlessOptions(
        ["--headless", "--host", "pi.hole", "--output", "queries.jsonl", "--format", "jsonl"],
        { PIHOLE_PASSWORD: "memory-only" },
      ),
    );
    expect(options.connection.secret).toBe("memory-only");
    expect(options.output).toBe("queries.jsonl");
    const rejected = await Effect.runPromiseExit(
      parseHeadlessOptions(
        ["--headless", "--host", "pi.hole", "--output", "x.csv", "--password", "leak"],
        {},
      ),
    );
    expect(rejected._tag).toBe("Failure");
  });
});
