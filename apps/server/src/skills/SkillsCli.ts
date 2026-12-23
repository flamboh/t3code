import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSelfInvocation, selfInvocationArgs } from "@t3tools/shared/nodeRuntime";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";

export class SkillsCliError extends Schema.TaggedError<SkillsCliError>()("SkillsCliError", {
  exitCode: Schema.optional(Schema.Number),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The skills installer failed to read that source.";
  }
}

const AddResult = Schema.Struct({
  name: Schema.optional(Schema.String),
  status: Schema.Literals(["installed", "skipped", "failed"]),
  reason: Schema.optional(Schema.NullOr(Schema.String)),
  error: Schema.optional(Schema.NullOr(Schema.String)),
});
export type SkillsCliAddResult = typeof AddResult.Type;
const decodeAddResults = Schema.decodeUnknownEffect(fromLenientJson(Schema.Array(AddResult)));

export interface SkillsCliAddInput {
  readonly source: string;
  readonly skills: ReadonlyArray<string>;
  readonly fullDepth: boolean;
  readonly cwd: string;
}

export class SkillsCli extends Context.Service<
  SkillsCli,
  {
    readonly add: (
      input: SkillsCliAddInput,
    ) => Effect.Effect<ReadonlyArray<SkillsCliAddResult>, SkillsCliError>;
  }
>()("t3/skills/SkillsCli") {}

const TIMEOUT = "3 minutes";
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

const make = Effect.gen(function* () {
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const self = yield* resolveSelfInvocation();
  const environment = yield* HostProcess.Environment;

  const add: SkillsCli["Service"]["add"] = Effect.fn("SkillsCli.add")(function* (input) {
    const result = yield* processRunner
      .run({
        command: self.command,
        args: [
          ...selfInvocationArgs(self, [
            "skills-cli",
            "add",
            input.source,
            "--skill",
            ...input.skills,
            "--agent",
            "universal",
            ...(input.fullDepth ? ["--full-depth"] : []),
            "--project",
            "--yes",
            "--json",
          ]),
        ],
        cwd: input.cwd,
        env: {
          ...environment,
          ELECTRON_RUN_AS_NODE: "1",
          DISABLE_TELEMETRY: "1",
          DO_NOT_TRACK: "1",
          GIT_TERMINAL_PROMPT: "0",
        },
        stdin: "",
        timeout: TIMEOUT,
        maxOutputBytes: MAX_OUTPUT_BYTES,
      })
      .pipe(Effect.mapError((cause) => new SkillsCliError({ cause })));
    return yield* decodeAddResults(result.stdout).pipe(
      Effect.mapError((cause) => new SkillsCliError({ exitCode: result.code ?? undefined, cause })),
    );
  });

  return SkillsCli.of({ add });
});

export const layer = Layer.effect(SkillsCli, make);
