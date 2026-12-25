/** @jsxImportSource @opentui/solid */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { testRender } from "@opentui/solid";

import { App } from "../src/App";

const row = {
  id: 1,
  time: 1788220801,
  type: "A",
  domain: "synthetic.example",
  cname: null,
  status: "FORWARDED",
  client: { ip: "192.0.2.1", name: null },
  dnssec: null,
  reply: { type: "IP", time: 1 },
  list_id: null,
  upstream: null,
  ede: { code: 0, text: null },
};
const fields = [
  "domain",
  "client_ip",
  "client_name",
  "upstream",
  "type",
  "status",
  "reply",
  "dnssec",
];

let directory: string;
let presetPath: string | undefined;
let close: Array<() => void> = [];
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "pihole-app-"));
  presetPath = process.env.PIHOLE_EXPORT_PRESETS;
  process.env.PIHOLE_EXPORT_PRESETS = join(directory, "presets.json");
});
afterEach(() => {
  for (const step of close.reverse()) step();
  close = [];
  if (presetPath === undefined) delete process.env.PIHOLE_EXPORT_PRESETS;
  else process.env.PIHOLE_EXPORT_PRESETS = presetPath;
  rmSync(directory, { recursive: true, force: true });
});

/** The real application against a loopback Pi-hole, driven by keys only. */
const openApp = async (
  options: {
    readonly domains?: ReadonlyArray<string>;
    readonly suggestions?: () => Response | Promise<Response>;
    readonly queries?: () => Response | Promise<Response>;
  } = {},
) => {
  const requests: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      requests.push(`${request.method} ${path}`);
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      if (path === "/api/auth")
        return Response.json({
          session: { valid: true, sid: "sid", validity: 1800, totp: false, message: null },
        });
      if (path === "/api/queries/suggestions")
        return (
          options.suggestions?.() ??
          Response.json({
            suggestions: {
              ...Object.fromEntries(fields.map((name) => [name, []])),
              domain: options.domains ?? [],
            },
          })
        );
      return (
        options.queries?.() ??
        Response.json({
          queries: [row],
          cursor: 1,
          recordsTotal: 1,
          recordsFiltered: 1,
          draw: 0,
          earliest_timestamp: 1,
          earliest_timestamp_disk: 1,
        })
      );
    },
  });
  const setup = await testRender(() => App(), { width: 140, height: 40 });
  close.push(
    () => server.stop(true),
    () => setup.renderer.destroy(),
  );
  const frame = async () => {
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  const until = async (ready: (text: string) => boolean) => {
    const deadline = Date.now() + 4000;
    let text = await frame();
    while (!ready(text)) {
      if (Date.now() > deadline) throw new Error(`Timed out on:\n${text}`);
      await Bun.sleep(20);
      text = await frame();
    }
    return text;
  };
  const tab = async (times: number) => {
    for (let index = 0; index < times; index += 1) {
      setup.mockInput.pressTab();
      await setup.renderOnce();
    }
  };
  await frame();
  await setup.mockInput.typeText(`http://127.0.0.1:${server.port}`);
  await tab(3); // host -> port -> method -> password
  await setup.mockInput.typeText("synthetic-password");
  setup.mockInput.pressEnter();
  return { ...setup, keys: setup.mockInput, requests, frame, until, tab };
};
const filtersReady = (text: string) => text.includes("DNS PROPERTIES");
type OpenApp = Awaited<ReturnType<typeof openApp>>;
const fetchRows = async (app: OpenApp) => {
  await app.until(filtersReady);
  await app.keys.typeText("01092026");
  await app.tab(1);
  await app.keys.typeText("02092026");
  app.keys.pressEnter();
  await app.until((text) => text.includes("synthetic.example"));
};

test("a login that cannot finish closes the session it opened", async () => {
  const app = await openApp({ suggestions: () => new Response("not JSON") });
  await app.until((text) => text.includes("Invalid API response"));
  await app.until(() => app.requests.includes("DELETE /api/auth"));
});

test("Esc cancels a pending login instead of quitting", async () => {
  const pending = Promise.withResolvers<Response>();
  close.push(() => pending.resolve(new Response("{}")));
  const app = await openApp({ suggestions: () => pending.promise });
  await app.until(() => app.requests.includes("GET /api/queries/suggestions"));
  app.keys.pressEscape();
  await app.until((text) => text.includes("Cancelled"));
  await app.until(() => app.requests.includes("DELETE /api/auth"));
});

test("opening an export from results does not claim that an export failed", async () => {
  const app = await openApp();
  await fetchRows(app);
  await app.until((text) => text.includes("1 queries"));
  app.keys.pressKey("e");
  expect(await app.until((text) => text.includes("STREAM ALL"))).not.toContain("Export failed");
});

test("a failed query never leaves the rows of the previous one on screen", async () => {
  let failing = false;
  const app = await openApp({
    queries: () =>
      failing
        ? Response.json({ error: { key: "unauthorized" } }, { status: 401 })
        : Response.json({
            queries: [row],
            cursor: 1,
            recordsTotal: 1,
            recordsFiltered: 1,
            draw: 0,
            earliest_timestamp: 1,
            earliest_timestamp_disk: 1,
          }),
  });
  await fetchRows(app);
  failing = true;
  app.keys.pressKey("f");
  expect(await app.until(filtersReady)).toMatch(/01\/09\/2026.*02\/09\/2026/);
  await app.keys.typeText("other.example");
  expect(await app.until((text) => text.includes("other.example"))).not.toContain("fother");
  app.keys.pressEnter();
  expect(await app.until((text) => text.includes("HTTP 401"))).not.toContain("synthetic.example");
});

test("loading a preset keeps its start date", async () => {
  writeFileSync(
    process.env.PIHOLE_EXPORT_PRESETS!,
    JSON.stringify({
      version: 1,
      presets: [
        {
          name: "Audit",
          filters: {
            from: "05/09/2026 10:00:00",
            until: "05/09/2026 11:00:00",
            timezone: "UTC",
            disk: true,
          },
        },
      ],
    }),
  );
  const app = await openApp();
  await app.until(filtersReady);
  await app.tab(12);
  app.keys.pressEnter();
  await app.until((text) => text.includes("LOAD Audit"));
  await app.tab(3);
  app.keys.pressEnter();
  await app.until(filtersReady);
  expect(await app.frame()).toContain("05/09/2026 10:00:00");
});

test("a preset that cannot be saved says so inside the dialog", async () => {
  // A file where the directory should be fails for every user, root included.
  writeFileSync(join(directory, "blocker"), "");
  const app = await openApp();
  await app.until(filtersReady);
  await app.keys.typeText("01092026");
  await app.tab(1);
  await app.keys.typeText("02092026");
  await app.tab(11);
  app.keys.pressEnter();
  await app.until((text) => text.includes("Preset name"));
  process.env.PIHOLE_EXPORT_PRESETS = join(directory, "blocker", "presets.json");
  await app.keys.typeText("Audit");
  app.keys.pressEnter();
  await app.until((text) => text.includes("blocker"));
});

test("a suggestion past the first screen stays visible and Enter only chooses it", async () => {
  const app = await openApp({
    domains: Array.from({ length: 30 }, (_, index) => `host-${index}.example`),
  });
  await app.until(filtersReady);
  await app.keys.typeText("01092026");
  await app.tab(1);
  await app.keys.typeText("02092026");
  await app.tab(2);
  app.keys.pressKey(" ", { ctrl: true });
  await app.until((text) => text.includes("host-0.example"));
  for (let index = 0; index < 25; index += 1) app.keys.pressArrow("down");
  await app.until((text) => text.includes("> host-25.example"));
  app.keys.pressEnter();
  await app.until(filtersReady);
  await Bun.sleep(300); // Enter chose the value; it must not also run the query
  expect(app.requests).not.toContain("GET /api/queries");
});
