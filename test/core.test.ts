import { expect, test } from "bun:test";

import { Effect, Exit } from "effect";

import { baseUrl } from "../src/lib/query";

const form = { scheme: "http", authMethod: "none", secret: "", totp: "" } as const;

test("the address accepts what a person copies and refuses a port it cannot use", async () => {
  for (const [host, port, expected] of [
    ["10.200.0.242", "", "http://10.200.0.242"],
    ["pi.hole", "8080", "http://pi.hole:8080"],
    ["https://pi.hole/api/", "", "https://pi.hole"],
    ["https://pi.hole/admin/login?next=/#top", "", "https://pi.hole"],
    ["https://proxy.example/dns/admin", "", "https://proxy.example/dns"],
    ["pi.hole", "80a", undefined],
    ["pi.hole", "99999", undefined],
  ] as const) {
    const exit = await Effect.runPromiseExit(baseUrl({ ...form, host, port }));
    expect(Exit.isSuccess(exit) ? exit.value : undefined).toBe(expected);
  }
});
