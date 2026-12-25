# Architecture

| Path | What it does |
| --- | --- |
| `crates/pihole-core` | Pi-hole HTTP client, date conversion, pagination, cancellation, the four file writers, offline snapshot reader and local diagnostics |
| `crates/pihole-backend` | Runs the core for the terminal app: one JSON request on stdin, progress and one result on stdout |
| `crates/pihole-desktop` | Desktop app in [Rune](https://github.com/anomalyco/rune), linked to the core |
| `crates/pihole-platform` | Windows checks that a path is on a local drive |
| `crates/pihole-launcher` | Single-file Windows executable of the terminal app |
| `src` | Command line and terminal interface in Bun, SolidJS, OpenTUI and Effect |

## Requests and cancellation

Credentials reach the backend on stdin, never as arguments. A second line on stdin, or
its end, cancels the work, so a backend does not outlive the interface that started it.
Redirects are refused, because they could carry the session elsewhere. Query requests
are never retried; other requests are tried up to three times.

FTL returns at most 10,000 rows per page. The first page's cursor is kept for the whole
export, and `start` advances by the number of rows received. The cursor only limits the
highest ID: FTL still reads the skipped rows for each page. Ranges over 48 hours are
refused in the core, whatever the filters.

## Files

An export holds one page in memory and writes to `.<name>.pihole-<id>.partial` beside
the destination. The file is flushed, synchronized and renamed only after the last row,
so a failure or cancellation leaves an earlier export as it was. The partial file is
kept for inspection. A cancelled Parquet file may have no footer.

The compiled terminal app embeds its backend, and the Linux desktop file its window
libraries. Both extract into a private temporary folder and remove it on exit.
`PIHOLE_BACKEND_PATH` selects a backend in source mode only.

## Dependencies

- `mise.toml` selects Rust, Bun and hk. `Cargo.lock` and `bun.lock` are committed.
- Solid stays on 1.x until OpenTUI supports 2.x. Update OpenTUI and Solid together.
- Rune, rune-kit and the eight patches in the root `Cargo.toml` use one revision. When
  it changes, copy the matching patches from Rune's own `Cargo.toml`.
- Desktop builds on Linux need the xkbcommon and wayland-client development packages.
  The default Cargo workspace members leave the desktop out, so other builds do not.

## Desktop checks

`mise run desktop-check` lints and tests the desktop. To see it start without a request:

```sh
cargo run -p pihole-desktop -- --snap /tmp/pihole.png --tree /tmp/pihole-tree.json --settle
```

Use a loopback fixture, never a real Pi-hole or its history, to try an export.

## Releases

A push to `main` publishes a development build through `dev.yml`. `stable.yml` publishes
the version in `package.json`, from a `v<version>` tag or by hand with the SHA of a
validated `main` commit. Both use `packages.yml`, which tests the packaged files first.
