import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import * as SkillInstaller from "./SkillInstaller.ts";

const PlatformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const decodeLock = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.Number,
      lastSelectedAgents: Schema.optional(Schema.Array(Schema.String)),
      skills: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
);

const setup = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-skill-installer-" });
  const home = path.join(base, "home");
  const source = path.join(yield* fileSystem.realPath(base), "source");
  const write = (relative: string, contents: string) =>
    fileSystem
      .makeDirectory(path.dirname(path.join(source, relative)), { recursive: true })
      .pipe(Effect.andThen(fileSystem.writeFileString(path.join(source, relative), contents)));
  yield* fileSystem.makeDirectory(home);
  yield* write("review/SKILL.md", "---\nname: Git Review\ndescription: Review with git.\n---\n");
  yield* write("review/bin/run", "#!/bin/sh\n");
  yield* write("notes/SKILL.md", "---\nname: notes\ndescription: Take notes.\n---\n");
  yield* fileSystem.writeFileString(path.join(base, "secret"), "private");
  yield* fileSystem.symlink(path.join(base, "secret"), path.join(source, "notes", "secret"));

  const installer = yield* SkillInstaller.SkillInstaller.pipe(
    Effect.provide(SkillInstaller.layer.pipe(Layer.provide(ProcessRunner.layer))),
    Effect.provideService(HostProcess.Environment, {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_STATE_HOME: "",
    }),
    Effect.provideService(HostProcess.Arguments, [
      process.execPath,
      path.resolve(import.meta.dirname, "../bin.ts"),
    ]),
    Effect.provideService(HostProcess.IsExecutable, false),
  );
  return { fileSystem, path, installer, home, source, write };
});

it.effect("reads a source without touching the home folder or following links out of it", () =>
  Effect.gen(function* () {
    const { fileSystem, installer, home, source } = yield* setup;
    const { skills } = yield* installer.preview(source);
    assert.deepEqual(
      skills.map((skill) => [
        skill.name,
        skill.folder,
        skill.description,
        skill.scripts,
        skill.files.map((file) => file.path),
      ]),
      [
        ["Git Review", "git-review", "Review with git.", true, ["SKILL.md", "bin/run"]],
        ["notes", "notes", "Take notes.", false, ["SKILL.md"]],
      ],
    );
    assert.deepEqual(yield* fileSystem.readDirectory(home), []);
    const empty = yield* installer.preview(home).pipe(Effect.flip);
    assert.equal(empty.reason, "noSkills");
  }).pipe(Effect.scoped, Effect.provide(PlatformLayer)),
);

it.effect("records a fetched skill so it can be fetched again from the lock", () =>
  Effect.gen(function* () {
    const { fileSystem, path, installer, home, source, write } = yield* setup;
    const lockPath = path.join(home, ".agents", ".skill-lock.json");
    yield* fileSystem.makeDirectory(path.dirname(lockPath));
    yield* fileSystem.writeFileString(
      lockPath,
      JSON.stringify({
        version: 3,
        lastSelectedAgents: ["codex"],
        skills: {
          remote: {
            source: "acme/tools",
            sourceType: "github",
            sourceUrl: "https://github.com/acme/tools.git",
            ref: "release/1",
            skillPath: "skills/remote/SKILL.md",
            skillFolderHash: "abc",
            custom: true,
          },
        },
      }),
    );

    const fetched = yield* installer.fetch({ source, skills: ["Git Review", "missing"] });
    assert.deepEqual(
      fetched.skills.map(({ name, folder }) => [name, path.basename(folder)]),
      [["Git Review", "git-review"]],
    );
    assert.deepEqual(
      fetched.notFetched.map(({ name, status }) => [name, status]),
      [["missing", "skipped"]],
    );
    yield* installer.recordInstalled(fetched.skills);

    const lock = yield* decodeLock(yield* fileSystem.readFileString(lockPath));
    assert.deepEqual(lock.lastSelectedAgents, ["codex"]);
    assert.equal(lock.skills.remote?.custom, true);
    assert.equal(lock.skills["Git Review"]?.source, source);
    assert.match(String(lock.skills["Git Review"]?.skillFolderHash), /^[0-9a-f]{64}$/);

    const sources = yield* installer.sources;
    assert.deepEqual(sources.get("remote")?.reinstall, {
      source: "acme/tools/skills/remote#release%2F1",
      skill: "remote",
      fullDepth: false,
    });
    const origin = yield* installer.sourceOf("git-review");
    assert.equal(origin?.key, "Git Review");
    const reinstall = origin?.reinstall;
    assert.isOk(reinstall);
    yield* write("review/SKILL.md", "---\nname: Git Review\ndescription: Newer.\n---\n");
    const again = yield* installer.fetch({ ...reinstall, skills: [reinstall.skill] });
    const contents = yield* fileSystem.readFileString(
      path.join(again.skills[0]!.folder, "SKILL.md"),
    );
    assert.include(contents, "Newer.");

    yield* installer.forgetInstalled("git-review");
    assert.deepEqual([...(yield* installer.sources).keys()], ["remote"]);
    assert.isFalse(yield* fileSystem.exists(`${lockPath}.lock`));

    yield* fileSystem.writeFileString(lockPath, "not json");
    const refused = yield* installer.recordInstalled(fetched.skills).pipe(Effect.flip);
    assert.equal(refused.reason, "io");
    assert.equal(yield* fileSystem.readFileString(lockPath), "not json");
  }).pipe(Effect.scoped, Effect.provide(PlatformLayer)),
);
