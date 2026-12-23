import {
  type EnvironmentId,
  PEER_LINK_SKILLS_CALL_ROUTE,
  PEER_LINK_SKILLS_CHANGES_ROUTE,
  SKILL_SYNC_PROTOCOL,
  SkillLibraryError,
  SkillSyncAnswer,
  SkillSyncCall,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Sse from "effect/encoding/Sse";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";

const isSkillLibraryError = Schema.is(SkillLibraryError);
const SILENT_STREAM_TIMEOUT = Duration.seconds(50);
const CALL_TIMEOUT = Duration.seconds(60);

const decodeAnswer = Schema.decodeUnknownEffect(SkillSyncAnswer);
const encodeCall = Schema.encodeEffect(Schema.fromJsonString(SkillSyncCall));

export class SkillHomeClient extends Context.Service<
  SkillHomeClient,
  {
    readonly call: (
      home: EnvironmentId,
      call: SkillSyncCall,
    ) => Effect.Effect<SkillSyncAnswer, SkillLibraryError>;
    readonly changes: (
      home: EnvironmentId,
      self: EnvironmentId,
    ) => Effect.Effect<Stream.Stream<void, SkillLibraryError>, SkillLibraryError, Scope.Scope>;
    readonly canReach: (home: EnvironmentId) => Effect.Effect<boolean>;
  }
>()("t3/skills/SkillHomeClient") {}

const offline = (message: string) => new SkillLibraryError({ reason: "offline", message });
const notLinked = new SkillLibraryError({
  reason: "notLinked",
  message: "This computer is no longer linked to the home computer. Link it again to keep syncing.",
});
const syncError = (message: string) => new SkillLibraryError({ reason: "sync", message });

const make = Effect.gen(function* () {
  const links = yield* PeerLinks.PeerLinks;
  const httpClient = yield* HttpClient.HttpClient;

  const resolve = Effect.fn("SkillHomeClient.resolve")(function* (home: EnvironmentId) {
    const resolved = yield* links
      .resolve(home)
      .pipe(
        Effect.mapError((error) =>
          error.reason === "unreachable"
            ? offline(error.message)
            : error.reason === "unknown_link" || error.reason === "expired"
              ? notLinked
              : syncError(error.message),
        ),
      );
    if (resolved.link.access !== "full-access") {
      return yield* syncError(
        `Syncing skills needs a full access link, because skills can carry scripts. Link ${resolved.link.label} again with full access.`,
      );
    }
    if (resolved.capabilities.skillSync !== SKILL_SYNC_PROTOCOL) {
      return yield* syncError(
        `${resolved.link.label} runs a T3 Code version that can't sync skills with this one. Update both computers.`,
      );
    }
    return resolved;
  });

  const refusal = (label: string, status: number) =>
    status === 401 || status === 403
      ? syncError(`${label} refused the link. Link it again with full access.`)
      : syncError(`${label} answered with an error (${status}).`);

  const renew = Effect.fnUntraced(function* (
    home: EnvironmentId,
    headers: Readonly<Record<string, string | undefined>>,
  ) {
    const renewed = Option.flatMap(
      Option.fromNullishOr(headers[McpInvocationContext.LINK_EXPIRES_AT_HEADER]),
      DateTime.make,
    );
    if (Option.isSome(renewed)) yield* links.recordExpiry(home, renewed.value);
  });

  const call: SkillHomeClient["Service"]["call"] = Effect.fn("SkillHomeClient.call")(
    function* (home, input) {
      const resolved = yield* resolve(home);
      const { label } = resolved.link;
      const body = yield* encodeCall(input).pipe(
        Effect.mapError(() => syncError("This computer could not describe its change.")),
      );
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const response = yield* HttpClient.withScope(httpClient).execute(
            HttpClientRequest.post(`${resolved.url}${PEER_LINK_SKILLS_CALL_ROUTE}`).pipe(
              HttpClientRequest.setHeaders({ authorization: `Bearer ${resolved.token}` }),
              HttpClientRequest.bodyText(body, "application/json"),
            ),
          );
          if (response.status !== 200) return yield* refusal(label, response.status);
          yield* renew(home, response.headers);
          return yield* response.json.pipe(Effect.flatMap(decodeAnswer));
        }),
      ).pipe(
        Effect.timeout(CALL_TIMEOUT),
        Effect.catchIf(
          (error) => !isSkillLibraryError(error),
          () => Effect.fail(offline(`${label} stopped answering.`)),
        ),
      );
    },
  );

  const changes: SkillHomeClient["Service"]["changes"] = Effect.fn("SkillHomeClient.changes")(
    function* (home, self) {
      const resolved = yield* resolve(home);
      const { label } = resolved.link;
      const query = new URLSearchParams({ environment: self });
      const response = yield* HttpClient.withScope(httpClient)
        .execute(
          HttpClientRequest.get(`${resolved.url}${PEER_LINK_SKILLS_CHANGES_ROUTE}?${query}`).pipe(
            HttpClientRequest.setHeaders({ authorization: `Bearer ${resolved.token}` }),
          ),
        )
        .pipe(
          Effect.timeout(PeerLinks.probeTimeout(resolved.url)),
          Effect.mapError(() => offline(`${label} did not answer.`)),
        );
      if (response.status !== 200) return yield* refusal(label, response.status);
      yield* renew(home, response.headers);
      return response.stream.pipe(
        Stream.timeoutOrElse({
          duration: SILENT_STREAM_TIMEOUT,
          orElse: () => Stream.fail(offline(`${label} went quiet.`)),
        }),
        Stream.decodeText,
        Stream.pipeThroughChannel(Sse.decode()),
        Stream.map(() => undefined),
        Stream.mapError(() => offline(`The connection to ${label} dropped.`)),
        Stream.concat(Stream.fail(offline(`${label} closed the connection.`))),
      );
    },
  );

  const canReach: SkillHomeClient["Service"]["canReach"] = (home) =>
    links.get(home).pipe(
      Effect.map((link) => Option.isSome(link) && link.value.access === "full-access"),
      Effect.orElseSucceed(() => false),
    );

  return SkillHomeClient.of({ call, changes, canReach });
});

export const layer = Layer.effect(SkillHomeClient, make);
