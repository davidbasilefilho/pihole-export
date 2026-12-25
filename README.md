# Pi-hole Export

A responsive keyboard-and-mouse terminal workbench for querying and exporting complete Pi-hole v6 query logs through the supported HTTP API.

![Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)

## Features

- Authenticates on every launch with an admin/application password, TOTP, an existing session ID, or Pi-hole's no-password mode.
- Uses only the Pi-hole v6 HTTP API: sign-in, suggestions, queries and, when you confirm it, adding a domain to the deny or allow list.
- Combines date/time, on-disk, domain, client IP/name, upstream, type, status, reply, and DNSSEC filters.
- Supports manual values and Pi-hole suggestions; `*` wildcards pass through to Pi-hole.
- Converts human local times in an explicit IANA timezone to exact Unix timestamps. Pi-hole's `from` boundary is inclusive and `until` is exclusive.
- Preserves Pi-hole's first-page cursor and advances `start` in 10,000-row pages, so results and exports are never silently truncated.
- Streams every matching row to CSV, JSONL, SQLite, or Parquet without retaining the complete export dataset.
- Supports aggregate analytics, local search/sort, and filter refinement from selected rows.
- Saves named query presets containing filters only; authentication material is never included.
- Provides `--headless` automation on the same query and export primitives used by the TUI.
- Keeps credentials only in memory, clears form copies after login, never persists them, and closes sessions created by this app on exit.

## Downloads

[Releases](https://github.com/davidbasilefilho/pihole-export/releases) provide six
standalone executable assets: `pihole-export-tui-v0.2.0-<platform>` and
`pihole-export-gui-v0.2.0-<platform>`, for `linux-x64`, `darwin-arm64`, and
`windows-x64` (Windows files end in `.exe`). Dev names also include the commit SHA.
Download just the interface you want; on Linux/macOS run `chmod +x <download>`.
GitHub's automatic source-code archives are not the application downloads.

- **TUI/headless:** the Rust backend is embedded. No sidecar download, Bun or Rust
  installation is required. `--headless` and `--output` work as in source mode.
- **GUI:** the native Rune desktop links the core directly. Linux also embeds the
  required window-library payload; fonts are embedded on every platform.
- Linux targets Ubuntu 24.04-compatible glibc; GUI requires an X11/Wayland desktop
  and a working Vulkan driver supplied by the OS. macOS uses system frameworks;
  Windows uses system graphics. These are unsigned developer executables, not
  signed/notarized installers.

The TUI backend and Linux GUI payload are extracted into a fresh private temporary
folder and cleaned up on normal exit. The temporary filesystem must allow execution;
set `TMPDIR` to a suitable private location if the default is mounted `noexec`.
Abrupt termination can leave temporary files. The compiled TUI always uses its own
embedded backend, ignoring source-mode backend overrides.

## Requirements

- Pi-hole v6 with HTTP API access
- [mise](https://mise.jdx.dev/) for the pinned Bun, Rust (rustfmt, Clippy, rust-analyzer) and hk tools; no system-wide tool installation is needed.
- A C linker for bundled SQLite. Desktop builds on Linux need more, listed in [the architecture notes](docs/architecture.md#dependencies).
- A true-color terminal

## Run

```sh
mise install
bun install --frozen-lockfile
mise run hooks   # format, lint and type checks before each commit
mise run dev
```

Enter an IP/domain such as `10.200.0.242`, or a full URL such as `https://pi.hole`. Use HTTPS whenever the terminal is not on the trusted Pi-hole network.

## Desktop app

```sh
mise run desktop
```

It offers the same filters, sign-in methods and formats, with a preview of 100 rows per
page. It writes to a path on the machine that runs it, keeps credentials only in memory
and closes only the sessions it opened. See [the architecture](docs/architecture.md) for
how the parts fit together.

## Controls

| Key | Action |
| --- | --- |
| `Tab` / `Shift+Tab` | Move through forms |
| `Ctrl+Space` | Open suggestions for the focused filter |
| `↑` / `↓`, `j` / `k` | Navigate rows or suggestions |
| `Enter` | Submit, inspect, or confirm |
| `f` | Edit active filters |
| `r` | Rerun the active query |
| `e` | Export all matching rows |
| `?` | Help |
| `Esc` | Back or cancel active work |
| `q` | Quit from results |

Normal typing is not intercepted while an input is focused.

Every form field, option, row, action, and dialog is also mouse-accessible. Clicking an input moves the same focus state used by Tab traversal, and mouse-wheel scrolling mirrors keyboard list navigation.

## Headless automation

```sh
PIHOLE_PASSWORD='...' pihole-export --headless --host pi.hole \
  --from '2026-08-31 00:00:00' --until '2026-09-01 00:00:00' \
  --timezone UTC --format jsonl --output queries.jsonl
```

Use `PIHOLE_PASSWORD`, `PIHOLE_TOTP`, or `PIHOLE_SESSION_ID` for authentication. Secret command-line flags are deliberately rejected so credentials are not exposed in shell history or process listings.

## Long or annual exports: isolated offline backup

Use **Offline snapshot** (Linux/Windows CLI, TUI or GUI) on a separate machine with independent CPU,
memory and storage. It reads an already-materialized, consistent local FTL SQLite
snapshot without API calls, DNS lookups, backup creation or online fallback. Do not
run it on the production DNS host, open a live database, or use shared production
storage (including UNC/NFS/SMB or a competing VM/container).

In the TUI, choose **Offline snapshot (Ctrl+O)** before connecting; in the GUI, switch
the mode button to **Offline snapshot (no API/DNS)**. Windows uses absolute local
drive paths and needs no WSL. The original v0.2.0 stable build has only the Linux CLI
path; Windows/UI support requires a build containing this change.

Read the [offline prerequisites, coverage and policy requirements](docs/offline-export.md)
before exporting. A trustworthy existing backup must cover the entire requested
period, with independently attested coverage and supported API privacy-policy
metadata. Unknown coverage or incompatible exclusion rules are rejected; stop if
these prerequisites or operational isolation cannot be established.

On the separate Linux export machine, using existing local files and a writable
destination directory (this example requests only three days):

```sh
./pihole-export --offline /srv/offline/snapshot.db \
  --coverage /srv/offline/coverage.json --isolated-backup \
  --from '2026-09-01' --until '2026-09-04' --timezone UTC \
  --format jsonl --output /srv/exports/history.jsonl
```

`--isolated-backup` confirms the operator has established isolation; it does not
prove physical separation automatically. Longer offline periods require matching
backup coverage. Only short synthetic fixtures have been tested: offline progress,
throughput and completion have **not been validated for a real year**. Measurements
are not annual-duration estimates or a guarantee of DNS availability. The offline GUI/TUI show real local phases and processed-row counts; the headless
CLI preserves its final JSON result on stdout. See the linked guide for
supported schemas, formats, memory bounds and limitations.

## Short API exports

Run the exporter on a separate client machine and write to its local disk. The request
still loads the Pi-hole itself, and filters do not prove that a scan is cheap.

**Ranges above 48 hours are refused, with or without filters, and nothing is sent.** This
is a precaution after a reported DNS outage whose cause is not established; it does not
make shorter ranges safe. Do not retry a months-long request. Queries are never repeated
automatically. Only retained history can be exported.

In the TUI, **EXPORT TO FILE** on the filters screen streams the matching rows straight to
a file. **FETCH QUERIES** loads them for analysis first; exporting from that table asks
Pi-hole again for all matching rows, whatever the local search and sort.

The destination directory must exist. Rows go to a hidden `.partial` file beside the
destination, which replaces it only when the export is complete. After a failure or a
cancellation the earlier file is unchanged and the partial file stays for inspection.

## Checks

```sh
mise run check          # format, lint and types: run before a push
bun test test/<file>    # the tests of what you changed
mise run test           # every test; CI runs it on Linux, macOS and Windows
```

`bun test` needs the backend: build it once with `cargo build -p pihole-backend --locked`.
After `mise run compile`, `test/pty_export.py` drives the compiled app in a real terminal
(Linux and macOS, with `pip install pexpect==4.9.0 pyte==0.8.2`). Tests use loopback
fixtures and never contact a Pi-hole.

Name a branch `release/<version>/<type>/<change>` by the release it ships in, for example
`release/0.3.0/fix/login`, and open its pull request against `main`.

## Security

Passwords, TOTP values, and session IDs are never written to configuration, logs, or exports. Network failures deliberately omit request details so credentials cannot leak through error rendering. CSV files can contain sensitive DNS history; protect their destination and delete them when no longer needed.

### Local diagnostics

The export dialog and the desktop show the folder of the local logs:

- Linux: `$XDG_STATE_HOME/pihole-export/logs`, by default `~/.local/state/pihole-export/logs`
- macOS: `~/Library/Logs/pihole-export/logs`
- Windows: `%LOCALAPPDATA%\pihole-export\logs`

The last 32 operations are kept. Each records the time, version, format, durations, page
and row counts and an outcome from a fixed list: never credentials, addresses, filters,
DNS records, paths or server messages. `zero_results` is a completed export with no rows.
A start without an end means the process stopped first. There is no telemetry.

## License

Apache License 2.0. See [LICENSE](LICENSE).
