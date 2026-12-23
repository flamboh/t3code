import {
  EnvironmentId,
  PEER_LINK_SKILLS_CALL_ROUTE,
  PEER_LINK_SKILLS_CHANGES_ROUTE,
  SkillSyncAnswer,
  SkillSyncCall,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { eventStreamResponse } from "../eventStreamResponse.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SkillLibrary from "./SkillLibrary.ts";
import * as SkillStore from "./SkillStore.ts";

const NO_STORE = { "cache-control": "no-store" };
const ACCESS_RECHECK_INTERVAL = Duration.seconds(30);
const MAX_CALL_BYTES = 8 * 1024 * 1024;

const decodeCall = Schema.decodeUnknownEffect(Schema.fromJsonString(SkillSyncCall));
const encodeAnswer = Schema.encodeEffect(SkillSyncAnswer);

const refusal = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: NO_STORE });

const admitLink = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers.origin !== undefined) return refusal(403, "origin_not_allowed");
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const settings = yield* ServerSettings.ServerSettingsService;
  const verify = auth.authenticateMcpClient(request).pipe(Effect.option);
  const client = yield* verify;
  if (client._tag === "None") return refusal(401, "unauthorized");
  if (!client.value.peerLink) return refusal(403, "not_a_link_session");
  if (client.value.access !== "full-access") return refusal(403, "full_access_needed");
  if (settings.managedPolicy?.limits?.linkedEnvironments === false) {
    return refusal(403, "linked_environments_off");
  }
  const { linkExpiresAt } = client.value;
  return {
    request,
    headers:
      linkExpiresAt === undefined
        ? {}
        : { [McpInvocationContext.LINK_EXPIRES_AT_HEADER]: DateTime.formatIso(linkExpiresAt) },
    revoked: verify.pipe(
      Effect.repeat({
        schedule: Schedule.spaced(ACCESS_RECHECK_INTERVAL),
        until: (current) => current._tag === "None" || current.value.access !== "full-access",
      }),
    ),
  };
});

const callRoute = HttpRouter.add(
  "POST",
  PEER_LINK_SKILLS_CALL_ROUTE,
  Effect.gen(function* () {
    const admitted = yield* admitLink;
    if (HttpServerResponse.isHttpServerResponse(admitted)) return admitted;
    if (Number(admitted.request.headers["content-length"] ?? 0) > MAX_CALL_BYTES) {
      return refusal(413, "too_large");
    }
    const library = yield* SkillLibrary.SkillLibrary;
    const call = yield* admitted.request.text.pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_CALL_BYTES)),
      Effect.flatMap(decodeCall),
      Effect.option,
    );
    if (call._tag === "None") return refusal(400, "invalid_request");
    const answer = yield* library
      .answer(call.value)
      .pipe(Effect.flatMap(encodeAnswer), Effect.option);
    if (answer._tag === "None") return refusal(500, "answer_failed");
    return HttpServerResponse.jsonUnsafe(answer.value, {
      headers: { ...NO_STORE, ...admitted.headers },
    });
  }),
);

const changesRoute = HttpRouter.add(
  "GET",
  PEER_LINK_SKILLS_CHANGES_ROUTE,
  Effect.gen(function* () {
    const admitted = yield* admitLink;
    if (HttpServerResponse.isHttpServerResponse(admitted)) return admitted;
    const params = new URLSearchParams(admitted.request.url.split("?", 2)[1] ?? "");
    const environment = params.get("environment");
    if (!environment) return refusal(400, "invalid_request");
    const library = yield* SkillLibrary.SkillLibrary;
    const store = yield* SkillStore.SkillStore;
    const response = eventStreamResponse(
      Stream.unwrap(
        library
          .computerOnline(EnvironmentId.make(environment))
          .pipe(Effect.as(SubscriptionRef.changes(store.homeChanges))),
      ).pipe(Stream.interruptWhen(admitted.revoked)),
      (count) => Effect.succeed(String(count)),
    );
    return HttpServerResponse.setHeaders(response, admitted.headers);
  }),
);

export const layer = Layer.mergeAll(callRoute, changesRoute);
