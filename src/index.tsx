#!/usr/bin/env bun
/** @jsxImportSource @opentui/solid */
import { render } from "@opentui/solid";
import { Effect } from "effect";

import { App } from "./App";
import { headlessUsage, isHeadlessInvocation, runHeadless } from "./lib/headless";
import { runOffline } from "./lib/offline";
import { runtime } from "./lib/runtime";

const args = process.argv.slice(2);

const runCommand = <A,>(name: string, usage: string, run: (signal: AbortSignal) => Promise<A>) => {
  // Interrupting, rather than dying, closes the session this command opened.
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.once(signal, () => controller.abort());
  run(controller.signal)
    .then((result) => process.stdout.write(`${JSON.stringify(result)}\n`))
    .catch((error) => {
      process.stderr.write(
        controller.signal.aborted ? `${name}: Cancelled\n` : `${name}: ${String(error)}\n${usage}`,
      );
      process.exitCode = 1;
    });
};

if (args.includes("--offline")) {
  runCommand("pihole-export offline", "", (signal) =>
    Effect.runPromise(runOffline(args), { signal }),
  );
} else if (isHeadlessInvocation(args)) {
  runCommand("pihole-export", `\n${headlessUsage}\n`, (signal) =>
    runtime.runPromise(runHeadless(args), { signal }),
  );
} else {
  Effect.runFork(
    Effect.tryPromise({
      try: () => render(() => <App />, { exitOnCtrlC: false }),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => process.stderr.write(`pihole-export: ${String(error)}\n`)),
      ),
    ),
  );
}
