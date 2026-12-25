import { Effect } from "effect";

import { backend } from "./backend";
import type { ConnectionForm, Query, Session, Suggestions } from "./model";
import type { QuerySpec } from "./query";

export type DomainMutationAction = "block" | "unblock";
export interface AuthenticatedConnection {
  readonly baseUrl: string;
  readonly session: Session;
  readonly ownedSession: boolean;
}
export const authenticate = (baseUrl: string, form: ConnectionForm) =>
  backend<AuthenticatedConnection>({ op: "auth", url: baseUrl, form });
export const logout = (connection: AuthenticatedConnection) =>
  backend<void>({ op: "logout", connection });
/** Logs out on a best-effort basis; an unresponsive Pi-hole must not keep the app open. */
export const closeSession = (connection: AuthenticatedConnection) =>
  logout(connection).pipe(Effect.interruptible, Effect.timeout("2 seconds"), Effect.ignore);
export const fetchSuggestions = (connection: AuthenticatedConnection) =>
  backend<Suggestions>({ op: "suggestions", connection });
export const mutateDomain = (
  connection: AuthenticatedConnection,
  domain: string,
  action: DomainMutationAction,
) => backend<void>({ op: "mutate", connection, domain, action });

export const fetchAllQueries = (connection: AuthenticatedConnection, spec: QuerySpec) =>
  backend<ReadonlyArray<Query>>({ op: "query", connection, spec });
