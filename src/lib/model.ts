import { Data, Effect, Schema } from "effect";

const OptionalText = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("")));

export const AuthMethod = Schema.Literals(["password", "session", "none"]);
export type AuthMethod = typeof AuthMethod.Type;

export const ConnectionForm = Schema.Struct({
  host: Schema.NonEmptyString.check(Schema.isTrimmed()),
  scheme: Schema.Literals(["http", "https"]),
  port: OptionalText,
  authMethod: AuthMethod,
  secret: OptionalText,
  totp: OptionalText,
});
export type ConnectionForm = typeof ConnectionForm.Type;

export const FilterForm = Schema.Struct({
  from: Schema.NonEmptyString.check(Schema.isTrimmed()),
  until: Schema.NonEmptyString.check(Schema.isTrimmed()),
  timezone: Schema.NonEmptyString.check(Schema.isTrimmed()),
  disk: Schema.Boolean,
  domain: OptionalText,
  clientIp: OptionalText,
  clientName: OptionalText,
  upstream: OptionalText,
  type: OptionalText,
  status: OptionalText,
  reply: OptionalText,
  dnssec: OptionalText,
});
export type FilterForm = typeof FilterForm.Type;

export const QueryPreset = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isTrimmed()),
  filters: FilterForm,
});
export type QueryPreset = typeof QueryPreset.Type;

export const PresetFile = Schema.Struct({
  version: Schema.Literal(1),
  presets: Schema.Array(QueryPreset),
});
export type PresetFile = typeof PresetFile.Type;

export const ExportFormat = Schema.Literals(["csv", "jsonl", "sqlite", "parquet"]);
export type ExportFormat = typeof ExportFormat.Type;

export const Session = Schema.Struct({
  valid: Schema.Boolean,
  totp: Schema.Boolean,
  sid: Schema.NullOr(Schema.String),
  csrf: Schema.optional(Schema.NullOr(Schema.String)),
  validity: Schema.Number,
  message: Schema.NullOr(Schema.String),
});
export type Session = typeof Session.Type;

export const Query = Schema.Struct({
  id: Schema.Number,
  time: Schema.Number,
  type: Schema.String,
  domain: Schema.String,
  cname: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  client: Schema.Struct({ ip: Schema.String, name: Schema.NullOr(Schema.String) }),
  dnssec: Schema.NullOr(Schema.String),
  reply: Schema.Struct({ type: Schema.NullOr(Schema.String), time: Schema.Number }),
  list_id: Schema.NullOr(Schema.Number),
  upstream: Schema.NullOr(Schema.String),
  ede: Schema.Struct({ code: Schema.Number, text: Schema.NullOr(Schema.String) }),
});
export type Query = typeof Query.Type;

export type Suggestions = Readonly<
  Record<
    "domain" | "client_ip" | "client_name" | "upstream" | "type" | "status" | "reply" | "dnssec",
    ReadonlyArray<string>
  >
>;

export class ValidationError extends Data.TaggedError("ValidationError")<{
  readonly message: string;
}> {}
export class NetworkError extends Data.TaggedError("NetworkError")<{ readonly message: string }> {}
export class ApiError extends Data.TaggedError("ApiError")<{
  readonly status: number;
  readonly key: string;
  readonly message: string;
}> {}
export class DecodeError extends Data.TaggedError("DecodeError")<{ readonly message: string }> {}
export class WriteError extends Data.TaggedError("WriteError")<{
  readonly path: string;
  readonly message: string;
}> {}
export class PresetError extends Data.TaggedError("PresetError")<{ readonly message: string }> {}
export class CliError extends Data.TaggedError("CliError")<{ readonly message: string }> {}
