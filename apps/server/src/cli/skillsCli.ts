import * as Effect from "effect/Effect";
import { Argument, Command } from "effect/cli";

export async function runSkillsCli(args: ReadonlyArray<string>): Promise<void> {
  // The CLI exits right after printing JSON, and async pipe writes would be cut at 64 KiB.
  const stdout = process.stdout as typeof process.stdout & {
    readonly _handle?: { readonly setBlocking?: (blocking: boolean) => void };
  };
  stdout._handle?.setBlocking?.(true);
  process.argv = [process.argv[0] ?? "node", "skills", ...args];
  // @ts-expect-error -- the package exports its bin without type declarations
  await import("skills/bin/cli.mjs");
}

export const skillsCliCommand = Command.make("skills-cli", {
  args: Argument.String("args").pipe(Argument.variadic()),
}).pipe(
  Command.withDescription("Run the bundled skills installer."),
  Command.unlisted,
  Command.withHandler(({ args }) => Effect.promise(() => runSkillsCli(args))),
);
