import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Effect, Fiber } from "effect";

import { authenticate, fetchAllQueries, fetchSuggestions, logout } from "../src/lib/api";
import { backendBinary, exportNative } from "../src/lib/backend";

const session = { valid: true, sid: "synthetic-sid", validity: 1800, totp: false, message: null };
const spec = {
  from: 1788220800.125,
  until: 1788224400.875,
  disk: true,
  domain: " *.example ",
  clientIp: "192.0.2.*",
  clientName: "desk é",
  upstream: "192.0.2.53#53",
  type: "AAAA",
  status: "FORWARDED",
  reply: "IP",
  dnssec: "INSECURE",
};
const page = {
  queries: [],
  cursor: 42,
  recordsTotal: 0,
  recordsFiltered: 0,
  draw: 0,
  earliest_timestamp: 1788220800,
  earliest_timestamp_disk: 1788134400,
};
const run = <T>(effect: Effect.Effect<T, Error>) => Effect.runPromise(effect);

test("Rust API preserves filters, fractional boundaries, auth ownership and TOTP", async () => {
  const requests: { method: string; url: URL; sid: string | null; body: unknown }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      requests.push({
        method: request.method,
        url,
        sid: request.headers.get("X-FTL-SID"),
        body: request.method === "POST" ? await request.json() : null,
      });
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      return Response.json(url.pathname.endsWith("auth") ? { session } : page);
    },
  });
  try {
    const url = `http://127.0.0.1:${server.port}`;
    const form = {
      host: url,
      scheme: "http" as const,
      port: "",
      authMethod: "password" as const,
      secret: "synthetic-password",
      totp: " 123456 ",
    };
    const own = await run(authenticate(url, form));
    expect(requests[0]!.body).toEqual({ password: form.secret, totp: 123456 });
    expect(own.ownedSession).toBeTrue();
    expect(await run(fetchAllQueries(own, spec))).toEqual([]);
    expect(Object.fromEntries(requests[1]!.url.searchParams)).toEqual({
      from: "1788220800.125",
      until: "1788224400.875",
      disk: "true",
      start: "0",
      length: "10000",
      domain: "*.example",
      client_ip: "192.0.2.*",
      client_name: "desk é",
      upstream: "192.0.2.53#53",
      type: "AAAA",
      status: "FORWARDED",
      reply: "IP",
      dnssec: "INSECURE",
    });
    expect(requests[1]!.sid).toBe("synthetic-sid");
    await run(logout(own));
    const borrowed = await run(
      authenticate(url, { ...form, authMethod: "session", secret: " borrowed " }),
    );
    expect(borrowed.session.sid).toBe("borrowed");
    expect(borrowed.ownedSession).toBeFalse();
    await run(logout(borrowed));
    const none = await run(authenticate(url, { ...form, authMethod: "none" }));
    expect(none.ownedSession).toBeFalse();
    await run(logout(none));
    expect(requests.filter((r) => r.method === "DELETE")).toHaveLength(1);
    expect(requests[3]!.sid).toBe("borrowed");
    expect(requests[4]!.sid).toBeNull();
  } finally {
    server.stop(true);
  }
});

test("Rust reports API/decode errors and never follows credential-bearing redirects", async () => {
  let mode = "error";
  let redirected = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname === "/redirected") {
        redirected++;
        return Response.json({ session });
      }
      if (mode === "error")
        return Response.json(
          { error: { key: "unauthorized", message: "Synthetic failure" } },
          { status: 401 },
        );
      if (mode === "redirect")
        return new Response("{}", { status: 302, headers: { Location: "/redirected" } });
      if (mode === "proxy") return new Response("<html>Bad gateway</html>", { status: 502 });
      if (mode === "json") return new Response("not JSON");
      return Response.json({});
    },
  });
  const connection = { baseUrl: `http://127.0.0.1:${server.port}`, session, ownedSession: false };
  try {
    await expect(run(fetchAllQueries(connection, spec))).rejects.toMatchObject({
      _tag: "ApiError",
      status: 401,
      key: "unauthorized",
    });
    mode = "proxy";
    await expect(run(fetchAllQueries(connection, spec))).rejects.toMatchObject({
      _tag: "ApiError",
      message: "Pi-hole API request failed (HTTP 502)",
    });
    for (mode of ["json", "shape"])
      await expect(run(fetchAllQueries(connection, spec))).rejects.toMatchObject({
        _tag: "DecodeError",
      });
    await expect(run(fetchSuggestions(connection))).rejects.toMatchObject({ _tag: "DecodeError" });
    mode = "redirect";
    await expect(run(fetchAllQueries(connection, spec))).rejects.toMatchObject({
      _tag: "ApiError",
      status: 302,
    });
    expect(redirected).toBe(0);
  } finally {
    server.stop(true);
  }
});

test("cancellation interrupts the Rust HTTP export without late writes", async () => {
  let requested!: () => void;
  const started = new Promise<void>((resolve) => (requested = resolve));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch() {
      requested();
      await gate;
      return Response.json(page);
    },
  });
  const dir = mkdtempSync(join(tmpdir(), "pihole-rust-cancel-"));
  const path = join(dir, "out.csv");
  try {
    const fiber = Effect.runFork(
      exportNative(
        { baseUrl: `http://127.0.0.1:${server.port}`, session, ownedSession: false },
        spec,
        path,
        "csv",
      ),
    );
    await started;
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(existsSync(path)).toBeFalse();
    const partialPath = join(
      dir,
      readdirSync(dir).find((name) => name.endsWith(".partial"))!,
    );
    const partial = readFileSync(partialPath, "utf8");
    release();
    await Bun.sleep(50);
    expect(readFileSync(partialPath, "utf8")).toBe(partial);
    expect(partial.split("\r\n")).toHaveLength(2);
  } finally {
    release();
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
});

const stalledPihole = () => {
  const requests: string[] = [];
  const queried = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<Response>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      requests.push(`${request.method} ${pathname}`);
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      if (pathname === "/api/auth") return Response.json({ session });
      queried.resolve();
      return gate.promise;
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    queried: queried.promise,
    stop: () => {
      gate.resolve(new Response("{}"));
      server.stop(true);
    },
  };
};

// Windows delivers no SIGTERM: it ends the process, so no program can answer it there.
test.skipIf(process.platform === "win32")(
  "a terminated headless export logs out and publishes nothing",
  async () => {
    const pihole = stalledPihole();
    const dir = mkdtempSync(join(tmpdir(), "pihole-terminated-"));
    const output = join(dir, "out.csv");
    try {
      const child = Bun.spawn(
        [
          process.execPath,
          "src/index.tsx",
          ...["--headless", "--host", pihole.url, "--timezone", "UTC", "--output", output],
        ],
        { env: { ...process.env, PIHOLE_PASSWORD: "synthetic" }, stdout: "pipe", stderr: "pipe" },
      );
      await pihole.queried;
      child.kill("SIGTERM");
      expect(await child.exited).toBe(1);
      expect(await new Response(child.stderr).text()).toContain("Cancelled");
      expect(pihole.requests.at(-1)).toBe("DELETE /api/auth");
      expect(existsSync(output)).toBeFalse();
    } finally {
      pihole.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  15_000,
);

test("the worker stops its request when the interface that started it is gone", async () => {
  const pihole = stalledPihole();
  const child = Bun.spawn([backendBinary()], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  try {
    const connection = { baseUrl: pihole.url, session, ownedSession: true };
    child.stdin.write(`${JSON.stringify({ op: "query", connection, spec })}\n`);
    await child.stdin.flush();
    await pihole.queried;
    await child.stdin.end();
    expect(await new Response(child.stdout).json()).toMatchObject({ error: { _tag: "Cancelled" } });
  } finally {
    child.kill();
    pihole.stop();
  }
});

test("direct export reports real waiting, writing and finalizing phases", async () => {
  const directory = mkdtempSync(`${tmpdir()}/pihole-progress-`);
  let release!: () => void;
  let requestStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    requestStarted = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch() {
      requests++;
      requestStarted();
      await gate;
      return Response.json({
        queries: [],
        cursor: 0,
        recordsTotal: 0,
        recordsFiltered: 0,
        draw: 0,
        earliest_timestamp: 0,
        earliest_timestamp_disk: 0,
      });
    },
  });
  const phases: string[] = [];
  const connection = {
    baseUrl: `http://127.0.0.1:${server.port}`,
    session: { valid: true, sid: null, csrf: null, validity: 1800, totp: false, message: null },
    ownedSession: false,
  };
  const spec = {
    from: 1,
    until: 2,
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
  try {
    const done = Effect.runPromise(
      exportNative(connection, spec, `${directory}/empty.csv`, "csv", (p) =>
        phases.push(`${p.phase}:${p.rows}`),
      ),
    );
    await started;
    await Bun.sleep(40);
    expect(phases).toEqual(["waiting:0"]);
    release();
    await done;
    expect(phases).toEqual(["waiting:0", "writing:0", "finalizing:0"]);
    expect(requests).toBe(1);
  } finally {
    release();
    server.stop(true);
    rmSync(directory, { recursive: true, force: true });
  }
});
