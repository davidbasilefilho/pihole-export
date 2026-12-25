import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BunFileSystem } from "@effect/platform-bun";
import { Cause, Effect, Exit } from "effect";

import { authenticate, fetchAllQueries, mutateDomain } from "../src/lib/api";
import { runHeadless } from "../src/lib/headless";
import type { ConnectionForm } from "../src/lib/model";
import type { QuerySpec } from "../src/lib/query";

const total = 10_005;
const pageStarts: Array<{ start: number; cursor: string | null }> = [];
const domainMutations: Array<{ path: string; sid: string | null; body: unknown }> = [];
const makeQuery = (id: number) => ({
  id,
  time: 1_700_000_000 + id,
  type: "A",
  domain: `host-${id}.example`,
  cname: null,
  status: "FORWARDED",
  client: { ip: "10.0.0.2", name: "desktop" },
  dnssec: "INSECURE",
  reply: { type: "IP", time: 2 },
  list_id: null,
  upstream: "1.1.1.1#53",
  ede: { code: 0, text: null },
});

let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
const temp = mkdtempSync(join(tmpdir(), "pihole-export-test-"));

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/api/auth": {
        POST: async (request) => {
          const body = await request.json();
          if (
            typeof body === "object" &&
            body !== null &&
            "password" in body &&
            body.password === "correct"
          ) {
            return Response.json({
              session: {
                valid: true,
                totp: false,
                sid: "test-sid",
                csrf: null,
                validity: 1800,
                message: null,
              },
              took: 0.001,
            });
          }
          return Response.json(
            {
              error: { key: "unauthorized", message: "Invalid password", hint: null },
              took: 0.001,
            },
            { status: 401 },
          );
        },
        GET: () =>
          Response.json(
            {
              session: {
                valid: false,
                totp: false,
                sid: null,
                csrf: null,
                validity: -1,
                message: "password required",
              },
              took: 0.001,
            },
            { status: 401 },
          ),
      },
      "/api/queries": (request) => {
        const url = new URL(request.url);
        const start = Number(url.searchParams.get("start") ?? 0);
        pageStarts.push({ start, cursor: url.searchParams.get("cursor") });
        const count = Math.min(10_000, total - start);
        const queries = Array.from({ length: Math.max(0, count) }, (_, index) =>
          makeQuery(start + index + 1),
        );
        return Response.json({
          queries,
          cursor: 50_000,
          recordsTotal: total,
          recordsFiltered: total,
          draw: 0,
          earliest_timestamp: 1,
          earliest_timestamp_disk: 1,
          took: 0.01,
        });
      },
      "/api/domains/deny/exact": {
        POST: async (request) => {
          const body = await request.json();
          domainMutations.push({
            path: new URL(request.url).pathname,
            sid: request.headers.get("X-FTL-SID"),
            body,
          });
          if (
            typeof body === "object" &&
            body !== null &&
            "domain" in body &&
            body.domain === "failure.example"
          )
            return Response.json(
              { error: { key: "database_error", message: "Domain mutation failed", hint: null } },
              { status: 500 },
            );
          return Response.json(
            { domains: [], processed: { success: [body] }, took: 0.001 },
            { status: 201 },
          );
        },
      },
      "/api/domains/allow/exact": {
        POST: async (request) => {
          const body = await request.json();
          domainMutations.push({
            path: new URL(request.url).pathname,
            sid: request.headers.get("X-FTL-SID"),
            body,
          });
          return Response.json(
            { domains: [], processed: { success: [body] }, took: 0.001 },
            { status: 201 },
          );
        },
      },
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
});

const passwordForm = (password: string): ConnectionForm => ({
  host: baseUrl,
  scheme: "http",
  port: "",
  authMethod: "password",
  secret: password,
  totp: "",
});
const spec: QuerySpec = {
  from: 1_700_000_000,
  until: 1_700_086_400,
  disk: true,
  domain: "",
  clientIp: "",
  clientName: "",
  upstream: "",
  type: "",
  status: "",
  reply: "",
  dnssec: "",
};

describe("Pi-hole HTTP lifecycle", () => {
  test("paginates beyond Pi-hole's 10,000-row cap without truncation", async () => {
    pageStarts.length = 0;
    const connection = await Effect.runPromise(authenticate(baseUrl, passwordForm("correct")));
    const rows = await Effect.runPromise(fetchAllQueries(connection, spec));
    expect(rows).toHaveLength(total);
    expect(pageStarts).toEqual([
      { start: 0, cursor: null },
      { start: 10_000, cursor: "50000" },
    ]);
  }, 15_000);

  test("posts exact deny/allow domain mutations with the active Pi-hole session", async () => {
    domainMutations.length = 0;
    const connection = await Effect.runPromise(authenticate(baseUrl, passwordForm("correct")));
    await Effect.runPromise(mutateDomain(connection, "ads.example", "block"));
    await Effect.runPromise(mutateDomain(connection, "safe.example", "unblock"));
    expect(domainMutations).toEqual([
      {
        path: "/api/domains/deny/exact",
        sid: "test-sid",
        body: {
          domain: "ads.example",
          comment: "Added from Query Log",
          type: "deny",
          kind: "exact",
        },
      },
      {
        path: "/api/domains/allow/exact",
        sid: "test-sid",
        body: {
          domain: "safe.example",
          comment: "Added from Query Log",
          type: "allow",
          kind: "exact",
        },
      },
    ]);

    const failure = await Effect.runPromiseExit(
      mutateDomain(connection, "failure.example", "block"),
    );
    expect(Exit.isFailure(failure)).toBeTrue();
    if (Exit.isFailure(failure))
      expect(Cause.pretty(failure.cause)).toContain("Domain mutation failed");
  });

  test("runs headless automation on the same query/export primitives", async () => {
    const path = join(temp, "headless.jsonl");
    const result = await Effect.runPromise(
      runHeadless(
        [
          "--headless",
          "--host",
          baseUrl,
          "--auth",
          "password",
          "--from",
          "2023-11-14 22:13:20",
          "--until",
          "2023-11-15 22:13:20",
          "--timezone",
          "UTC",
          "--output",
          path,
          "--format",
          "jsonl",
        ],
        { PIHOLE_PASSWORD: "correct" },
      ).pipe(Effect.provide(BunFileSystem.layer)),
    );
    expect(result.count).toBe(total);
    expect(readFileSync(path, "utf8").trimEnd().split("\n")).toHaveLength(total);
    expect(readFileSync(path, "utf8")).not.toContain("correct");
  }, 15_000);

  test("login is tried three times before a lost connection is reported", async () => {
    // Deterministic transport failure, independent of OS/firewall refusal timing.
    let attempts = 0;
    const broken = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(socket) {
          attempts++;
          socket.end();
        },
        data() {},
      },
    });
    try {
      await expect(
        Effect.runPromise(authenticate(`http://127.0.0.1:${broken.port}`, passwordForm("correct"))),
      ).rejects.toMatchObject({ _tag: "NetworkError" });
      expect(attempts).toBe(3);
    } finally {
      broken.stop(true);
    }
  });

  test("a refused login reports Pi-hole's own reason", async () => {
    for (const [form, reason] of [
      [passwordForm("wrong"), "Invalid password"],
      [{ ...passwordForm(""), authMethod: "none" }, "password required"],
    ] as const)
      await expect(Effect.runPromise(authenticate(baseUrl, form))).rejects.toMatchObject({
        _tag: "ApiError",
        status: 401,
        message: reason,
      });
  });
});
