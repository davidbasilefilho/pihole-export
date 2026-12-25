/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test";

import { InputRenderable } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { createSignal } from "solid-js";

import { analyzeQueries } from "../src/lib/analytics";
import type { Query } from "../src/lib/model";
import { DomainActionDialog } from "../src/ui/dialogs";
import { Field } from "../src/ui/primitives";
import { ResultsScreen } from "../src/ui/screens/ResultsScreen";
import { theme } from "../src/ui/theme";

const resultQuery = (status: string | null): Query => ({
  id: 1,
  time: 1_700_000_000,
  type: "A",
  domain: "ads.example",
  cname: null,
  status,
  client: { ip: "10.0.0.2", name: "desktop" },
  dnssec: "INSECURE",
  reply: { type: "IP", time: 2 },
  list_id: null,
  upstream: "1.1.1.1#53",
  ede: { code: 0, text: null },
});

function ResultsHarness(props: { row: Query }) {
  return (
    <ResultsScreen
      width={120}
      height={24}
      rows={[props.row]}
      selected={0}
      busy={false}
      aggregate={false}
      analytics={analyzeQueries([props.row])}
      search=""
      sort="time-desc"
      actionFocus={0}
      onActionFocus={() => {}}
      onAction={() => {}}
      onSelect={() => {}}
      onInspect={() => {}}
      onMove={() => {}}
    />
  );
}

test("results action follows the selected query's BLOCK/UNBLOCK semantics", async () => {
  for (const [status, label] of [
    ["FORWARDED", "BLOCK"],
    ["DENYLIST", "UNBLOCK"],
  ] as const) {
    const setup = await testRender(() => <ResultsHarness row={resultQuery(status)} />, {
      width: 120,
      height: 24,
    });
    try {
      await setup.renderOnce();
      const frame = setup.captureCharFrame();
      expect(frame).toContain(label);
      if (label === "BLOCK") expect(frame).not.toContain("UNBLOCK");
    } finally {
      setup.renderer.destroy();
    }
  }
});

test("the domain confirmation runs only the control that was clicked", async () => {
  for (const [label, expected] of [
    ["CONFIRM BLOCK", "confirm"],
    ["CANCEL", "cancel"],
  ] as const) {
    const calls: string[] = [];
    const setup = await testRender(
      () => (
        <DomainActionDialog
          domain="ads.example"
          action="block"
          focus={0}
          onFocus={() => {}}
          onConfirm={() => calls.push("confirm")}
          onCancel={() => calls.push("cancel")}
        />
      ),
      { width: 80, height: 16 },
    );
    try {
      await setup.renderOnce();
      const lines = setup.captureCharFrame().split("\n");
      const y = lines.findIndex((line) => line.includes(label));
      await setup.mockMouse.click(lines[y]!.indexOf(label), y);
      expect(calls).toEqual([expected]);
    } finally {
      setup.renderer.destroy();
    }
  }
});

test("text stays readable on every background it is drawn on", () => {
  const luminance = (hex: string) => {
    const [red, green, blue] = [1, 3, 5]
      .map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
  };
  for (const text of ["fg", "muted", "green", "red", "yellow", "cyan", "magenta"] as const)
    for (const background of ["bg", "bgDark", "bgStripe", "bgHighlight", "selection"] as const) {
      if (background === "selection" && ["muted", "magenta"].includes(text)) continue; // never drawn
      const [dark, light] = [luminance(theme[text]), luminance(theme[background])].sort(
        (left, right) => left - right,
      );
      expect((light! + 0.05) / (dark! + 0.05), `${text} on ${background}`).toBeGreaterThan(4.5);
    }
});

test("date field clears once per focus entry and password bracketed paste stays masked", async () => {
  let value = "01/09/2026";
  const setup = await testRender(
    () => (
      <Field
        label="Date"
        value={value}
        focused
        clearOnFocus
        onFocus={() => {}}
        onInput={(v) => {
          value = v;
        }}
      />
    ),
    { width: 80, height: 8 },
  );
  await setup.renderOnce();
  expect(value).toBe("");
  const input = setup.renderer.currentFocusedRenderable as InputRenderable;
  await setup.mockInput.typeText("02/09/2026");
  await setup.renderOnce();
  expect(value).toBe("02/09/2026");
  input.focus();
  await setup.renderOnce();
  expect(value).toBe("02/09/2026");
  input.blur();
  input.focus();
  await setup.renderOnce();
  expect(value).toBe("");
  setup.renderer.destroy();
  const [secret, setSecret] = createSignal("");
  const password = await testRender(
    () => (
      <Field
        label="Password"
        secret
        value={secret()}
        focused
        onFocus={() => {}}
        onInput={setSecret}
      />
    ),
    { width: 80, height: 8 },
  );
  await password.renderOnce();
  password.renderer.keyInput.processPaste(new TextEncoder().encode("synthetic-password"));
  await password.renderOnce();
  expect(secret()).toBe("synthetic-password");
  expect(password.captureCharFrame()).not.toContain("synthetic-password");
  password.renderer.destroy();
});

test("export dialog keeps elapsed time and cancellation visible while waiting", async () => {
  const { ExportDialog } = await import("../src/ui/dialogs");
  let busy = true;
  let phase: "waiting" | "writing" | "finalizing" = "waiting";
  let rows = 0;
  let error = "";
  const setup = await testRender(
    () =>
      ExportDialog({
        path: "synthetic.csv",
        format: "csv",
        focus: 3,
        get busy() {
          return busy;
        },
        get progress() {
          return { phase, rows };
        },
        get error() {
          return error;
        },
        onFocus: () => {},
        onPath: () => {},
        onFormat: () => {},
        onExport: () => {},
        onCancel: () => {},
      }),
    { width: 140, height: 20 },
  );
  await Bun.sleep(1100);
  await setup.renderOnce();
  expect(setup.captureCharFrame()).toContain("1s elapsed");
  expect(setup.captureCharFrame()).toContain("Waiting for Pi-hole response");
  expect(setup.captureCharFrame()).toContain("CANCEL");
  phase = "writing";
  await Bun.sleep(220);
  await setup.renderOnce();
  expect(setup.captureCharFrame()).toContain("Writing received batch");
  phase = "finalizing";
  rows = 1;
  await Bun.sleep(220);
  await setup.renderOnce();
  expect(setup.captureCharFrame()).toContain("1 rows processed");
  busy = false;
  error = "Network request timed out";
  await Bun.sleep(220);
  await setup.renderOnce();
  expect(setup.captureCharFrame()).toContain(error);
  setup.renderer.destroy();
});
