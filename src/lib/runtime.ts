import { BunFileSystem } from "@effect/platform-bun";
import { FileSystem } from "effect";
import { ManagedRuntime } from "effect";

export type AppServices = FileSystem.FileSystem;
export const runtime = ManagedRuntime.make(BunFileSystem.layer);
