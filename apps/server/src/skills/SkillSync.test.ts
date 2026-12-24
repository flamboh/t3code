import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderDriverKind,
  SkillId,
  SkillLibraryError,
  SKILL_SYNC_PROTOCOL,
  type SkillBundleFile,
  SkillItemId,
  type SkillsState,
  type SkillSyncCall,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { descriptorOf } from "../peer/PeerLinks.testkit.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as SkillHistory from "./SkillHistory.ts";
import * as SkillHomeClient from "./SkillHomeClient.ts";
import * as SkillInstaller from "./SkillInstaller.ts";
import * as SkillLibrary from "./SkillLibrary.ts";
import * as SkillStore from "./SkillStore.ts";
import * as SkillSync from "./SkillSync.ts";
import * as SkillTree from "./SkillTree.ts";

type Services = SkillSync.SkillSync | SkillLibrary.SkillLibrary | SkillStore.SkillStore;

interface Network {
  readonly machines: Map<string, Context.Context<Services>>;
  readonly offline: Set<string>;
  readonly calls: Array<string>;
  failNext: string | null;
}

const offlineError = () => new SkillLibraryError({ reason: "offline", message: "No answer." });

const layerNetwork = (network: Network, self: string) =>
  Layer.succeed(SkillHomeClient.SkillHomeClient, {
    canReach: (home) => Effect.sync(() => network.machines.has(home)),
    call: (home, call: SkillSyncCall) =>
      Effect.suspend(() => {
        const machine = network.machines.get(home);
        network.calls.push(`${self}:${call.call}`);
        if (machine === undefined || network.offline.has(self) || network.offline.has(home)) {
          return Effect.fail(offlineError());
        }
        const library = Context.get(machine, SkillLibrary.SkillLibrary);
        const lost = network.failNext === `${self}:${call.call}`;
        if (lost) network.failNext = null;
        return library.answer(call).pipe(Effect.filterOrFail(() => !lost, offlineError));
      }),
    changes: (home, environmentId) =>
      Effect.gen(function* () {
        const machine = network.machines.get(home);
        if (machine === undefined || network.offline.has(self) || network.offline.has(home)) {
          return yield* offlineError();
        }
        yield* Context.get(machine, SkillLibrary.SkillLibrary).computerOnline(environmentId);
        return SubscriptionRef.changes(
          Context.get(machine, SkillStore.SkillStore).homeChanges,
        ).pipe(Stream.map(() => undefined));
      }),
  });

const machine = Effect.fnUntraced(function* (network: Network, name: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fileSystem.makeTempDirectoryScoped({ prefix: `t3-skills-${name}-` });
  const home = path.join(base, "home");
  for (const folder of [".claude", ".codex"]) {
    yield* fileSystem.makeDirectory(path.join(home, folder), { recursive: true });
  }
  const layer = SkillSync.layer.pipe(
    Layer.provideMerge(SkillLibrary.layer),
    Layer.provideMerge(SkillStore.layer),
    Layer.provide(SkillHistory.layer),
    Layer.provide(SkillTree.layer),
    Layer.provide(layerNetwork(network, name)),
    Layer.provide(SkillInstaller.layer.pipe(Layer.provide(ProcessRunner.layer))),
    Layer.provide(ProviderRegistryMock.layer()),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make(name)),
        getDescriptor: Effect.succeed(descriptorOf(name, name)),
      }),
    ),
    Layer.provide(ServerConfig.layerTest(base, path.join(base, "t3"))),
    Layer.fresh,
  );
  const start = Layer.build(layer).pipe(
    Effect.provideService(HostProcess.Environment, { HOME: home, USERPROFILE: home }),
  );
  const services = yield* start;
  network.machines.set(name, services);
  const file = (relative: string) => path.join(home, relative);
  const write = (relative: string, contents: string) =>
    fileSystem
      .makeDirectory(path.dirname(file(relative)), { recursive: true })
      .pipe(Effect.andThen(fileSystem.writeFileString(file(relative), contents)));
  const read = (relative: string) =>
    fileSystem.readFileString(file(relative)).pipe(Effect.orElseSucceed(() => null));
  const sync = Context.get(services, SkillSync.SkillSync);
  const state = sync.subscribe.pipe(Stream.runHead, Effect.map(Option.getOrThrow));
  const skill = (skillName: string) => SkillId.make(file(`.agents/skills/${skillName}`));
  return { name, home, file, write, read, sync, state, skill, services, start, fileSystem };
});
type Machine = Effect.Success<ReturnType<typeof machine>>;

const skillText = (name: string, body: string) =>
  `---\nname: ${name}\ndescription: About ${name}.\n---\n\n${body}\n`;

const until = (on: Machine, check: (state: SkillsState) => Effect.Effect<boolean>) =>
  on.sync.subscribe.pipe(Stream.filterEffect(check), Stream.runHead, Effect.asVoid);

const settled = (home: Machine, ...computers: ReadonlyArray<Machine>) =>
  until(home, ({ sync }) =>
    Effect.succeed(
      sync.role === "home" &&
        computers.every((computer) =>
          sync.computers.some(
            (entry) =>
              entry.environmentId === computer.name &&
              entry.online &&
              entry.error === null &&
              entry.problems.length === 0,
          ),
        ),
    ),
  );

const conflictOn = Effect.fnUntraced(function* (home: Machine) {
  yield* until(home, ({ sync }) =>
    Effect.succeed(sync.role === "home" && sync.conflicts.length > 0),
  );
  const { sync } = yield* home.state;
  assert(sync.role === "home");
  assert.strictEqual(sync.conflicts.length, 1);
  return sync.conflicts[0]!;
});

const historyOf = (on: Machine, name: string) =>
  Context.get(on.services, SkillLibrary.SkillLibrary).history({
    subject: { kind: "skill", id: on.skill(name) },
  });

const joinAll = Effect.fnUntraced(function* (home: Machine, ...computers: ReadonlyArray<Machine>) {
  yield* home.sync.change({ kind: "becomeHome" });
  for (const computer of computers) {
    yield* computer.sync.change({
      kind: "join",
      homeEnvironmentId: EnvironmentId.make(home.name),
      replace: [],
      shareInstructions: [],
    });
  }
  yield* settled(home, ...computers);
});

const save = Effect.fnUntraced(function* (on: Machine, name: string, contents: string) {
  const { hash } = yield* Context.get(on.services, SkillLibrary.SkillLibrary).readFile({
    subject: { kind: "skill", id: on.skill(name) },
    path: "SKILL.md",
  });
  yield* on.sync.change({
    kind: "writeFile",
    id: on.skill(name),
    path: "SKILL.md",
    contents,
    expectedHash: hash,
  });
});

const three = Effect.gen(function* () {
  const network: Network = { machines: new Map(), offline: new Set(), calls: [], failNext: null };
  const home = yield* machine(network, "studio");
  const laptop = yield* machine(network, "laptop");
  const desktop = yield* machine(network, "desktop");
  yield* home.write(".agents/skills/review/SKILL.md", skillText("review", "One."));
  yield* home.write(".agents/skills/review/bin/run", "#!/bin/sh\n");
  yield* home.fileSystem.chmod(home.file(".agents/skills/review/bin/run"), 0o755);
  yield* home.write(".agents/skills/notes/SKILL.md", skillText("notes", "Notes."));
  return { network, home, laptop, desktop };
});

const onDisk = (on: Machine, name: string) => on.read(`.agents/skills/${name}/SKILL.md`);
const has = (on: Machine, name: string, contents: string | null) =>
  until(on, () => onDisk(on, name).pipe(Effect.map((text) => text === contents)));

const PlatformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const test = (
  name: string,
  body: Effect.Effect<void, SkillLibraryError | PlatformError, Effect.Services<typeof three>>,
) => it.live(name, () => body.pipe(Effect.scoped, Effect.provide(PlatformLayer)));

test(
  "creates, edits, renames, deletes and restores reach every computer",
  Effect.gen(function* () {
    const { home, laptop, desktop } = yield* three;
    yield* joinAll(home, laptop, desktop);
    assert.strictEqual(yield* onDisk(laptop, "review"), skillText("review", "One."));
    const script = yield* laptop.fileSystem.stat(laptop.file(".agents/skills/review/bin/run"));
    assert.isTrue((script.mode & 0o111) !== 0);
    assert.strictEqual(
      yield* laptop.read(".claude/skills/review/SKILL.md"),
      skillText("review", "One."),
    );

    yield* save(home, "review", skillText("review", "Two."));
    yield* has(laptop, "review", skillText("review", "Two."));
    yield* has(desktop, "review", skillText("review", "Two."));

    yield* save(laptop, "review", skillText("review", "From the laptop."));
    yield* has(home, "review", skillText("review", "From the laptop."));
    yield* has(desktop, "review", skillText("review", "From the laptop."));

    const renamed = skillText("review", "From the laptop.").replace("name: review", "name: check");
    yield* home.sync.change({ kind: "rename", id: home.skill("review"), name: "check" });
    yield* has(laptop, "check", renamed);
    assert.isNull(yield* onDisk(laptop, "review"));
    assert.isNull(yield* laptop.read(".claude/skills/review/SKILL.md"));

    yield* home.sync.change({ kind: "delete", id: home.skill("check") });
    yield* has(laptop, "check", null);
    yield* has(desktop, "check", null);

    const deleted = (yield* home.state).deleted.find((entry) => entry.name === "check");
    yield* home.sync.change({ kind: "restore", revisionId: deleted!.revisionId });
    yield* has(laptop, "check", renamed);
    yield* settled(home, laptop, desktop);
  }),
);

test(
  "a computer that was offline catches up, and a deleted skill stays deleted",
  Effect.gen(function* () {
    const { network, home, laptop, desktop } = yield* three;
    yield* joinAll(home, laptop, desktop);
    network.offline.add("laptop");
    yield* home.sync.change({ kind: "delete", id: home.skill("notes") });
    yield* save(home, "review", skillText("review", "While you slept."));
    yield* has(desktop, "notes", null);
    assert.strictEqual(yield* onDisk(laptop, "notes"), skillText("notes", "Notes."));
    network.offline.delete("laptop");
    yield* laptop.sync.change({ kind: "syncNow" });
    yield* has(laptop, "notes", null);
    yield* has(laptop, "review", skillText("review", "While you slept."));
    yield* settled(home, laptop, desktop);
    assert.isNull(yield* onDisk(home, "notes"));
  }),
);

test(
  "an edit made in two places settles on home's version and keeps the other",
  Effect.gen(function* () {
    const { network, home, laptop, desktop } = yield* three;
    yield* joinAll(home, laptop, desktop);
    network.offline.add("laptop");
    yield* laptop.write(".agents/skills/review/SKILL.md", skillText("review", "Laptop."));
    yield* save(home, "review", skillText("review", "Studio."));
    network.offline.delete("laptop");
    yield* laptop.sync.change({ kind: "syncNow" });
    for (const each of [home, laptop, desktop]) {
      yield* has(each, "review", skillText("review", "Studio."));
    }
    yield* settled(home, laptop, desktop);
    const conflict = yield* conflictOn(home);
    const kept = yield* historyOf(home, "review");
    assert.isTrue(kept.revisions.some((revision) => revision.id === conflict.revisionId));

    yield* home.sync.change({ kind: "restore", revisionId: conflict.revisionId });
    for (const each of [home, laptop, desktop]) {
      yield* has(each, "review", skillText("review", "Laptop."));
    }
    yield* until(home, ({ sync }) =>
      Effect.succeed(sync.role === "home" && sync.conflicts.length === 0),
    );
  }),
);

test(
  "a skill deleted on one computer and edited on another stays, with the edit",
  Effect.gen(function* () {
    const { network, home, laptop, desktop } = yield* three;
    yield* joinAll(home, laptop, desktop);
    network.offline.add("laptop");
    yield* laptop.write(".agents/skills/review/SKILL.md", skillText("review", "Laptop."));
    yield* laptop.sync.change({ kind: "delete", id: laptop.skill("notes") });
    yield* home.sync.change({ kind: "delete", id: home.skill("review") });
    yield* save(home, "notes", skillText("notes", "Studio."));
    yield* has(desktop, "review", null);
    network.offline.delete("laptop");
    yield* laptop.sync.change({ kind: "syncNow" });
    for (const each of [home, laptop, desktop]) {
      yield* has(each, "review", skillText("review", "Laptop."));
      yield* has(each, "notes", skillText("notes", "Studio."));
    }
    yield* settled(home, laptop, desktop);
  }),
);

test(
  "a reply that never arrives does not lose or repeat a change",
  Effect.gen(function* () {
    const { network, home, laptop, desktop } = yield* three;
    yield* joinAll(home, laptop, desktop);
    network.failNext = "laptop:push";
    yield* save(laptop, "review", skillText("review", "Sent once."));
    yield* has(home, "review", skillText("review", "Sent once."));
    network.failNext = "laptop:item";
    yield* save(home, "notes", skillText("notes", "Fetched twice."));
    yield* has(laptop, "notes", skillText("notes", "Fetched twice."));
    yield* settled(home, laptop, desktop);
  }),
);

it.live.each([
  ["a half-written file is finished", true],
  ["an edit made after a crash is kept in History", false],
] as const)("after a crash while writing, %s", ([, torn]) =>
  Effect.gen(function* () {
    const { network, home, laptop, desktop } = yield* three;
    yield* joinAll(home, laptop, desktop);
    const store = Context.get(laptop.services, SkillStore.SkillStore);
    const item = Object.values(store.state().items).find((entry) => entry.name === "review")!;
    network.offline.add("laptop");
    const next = skillText("review", "Two.");
    yield* save(home, "review", next);
    const before = (yield* store.readLocal(item)).pipe(Option.getOrThrow).tree;
    yield* save(desktop, "review", next).pipe(Effect.ignore);
    yield* has(desktop, "review", next);
    const after = (yield* Context.get(desktop.services, SkillStore.SkillStore).readLocal(
      item,
    )).pipe(Option.getOrThrow).tree;
    yield* store.update((state) => ({
      ...state,
      writing: {
        itemId: item.id,
        name: "review",
        hash: torn ? "never reached" : after.hash,
        files: Object.fromEntries(
          after.files.map((file) => [
            file.path,
            [
              SkillStore.fileMark(before.files.find((old) => old.path === file.path)!),
              SkillStore.fileMark(file),
            ],
          ]),
        ),
      },
    }));
    const found = torn ? next : skillText("review", "Edited while T3 Code was off.");
    yield* laptop.write(".agents/skills/review/SKILL.md", found);
    network.offline.delete("laptop");
    yield* laptop.sync.change({ kind: "syncNow" });
    if (torn) {
      yield* settled(home, laptop, desktop);
      assert.strictEqual(yield* onDisk(laptop, "review"), next);
      return;
    }
    const conflict = yield* conflictOn(home);
    const { contents } = yield* Context.get(home.services, SkillLibrary.SkillLibrary).readFile({
      subject: { kind: "revision", id: conflict.revisionId },
      path: "SKILL.md",
    });
    assert.strictEqual(contents, found);
    yield* has(laptop, "review", next);
    assert.strictEqual(yield* onDisk(home, "review"), next);
  }).pipe(Effect.scoped, Effect.provide(PlatformLayer)),
);

test(
  "skills the library does not own are left alone until the user agrees",
  Effect.gen(function* () {
    const { home, laptop } = yield* three;
    yield* laptop.write(".codex/skills/review/SKILL.md", skillText("review", "Mine."));
    yield* laptop.write(".codex/skills/.system/builtin/SKILL.md", "built in");
    yield* laptop.write(".agents/skills/private/SKILL.md", skillText("private", "Private."));
    const preview = yield* laptop.sync
      .previewJoin({
        homeEnvironmentId: EnvironmentId.make("studio"),
      })
      .pipe(Effect.match({ onFailure: (error) => error.reason, onSuccess: () => "previewed" }));
    assert.strictEqual(preview, "sync");
    yield* home.sync.change({ kind: "becomeHome" });
    const plan = yield* laptop.sync.previewJoin({
      homeEnvironmentId: EnvironmentId.make("studio"),
    });
    assert.deepStrictEqual(
      plan.items.map((item) => [item.name, item.action, item.scripts]),
      [
        ["notes", "add", false],
        ["review", "replace", true],
      ],
    );
    assert.deepStrictEqual(plan.onlyHere, ["private"]);
    yield* laptop.sync.change({
      kind: "join",
      homeEnvironmentId: EnvironmentId.make("studio"),
      replace: [],
      shareInstructions: [],
    });
    yield* has(laptop, "notes", skillText("notes", "Notes."));
    const blocked = (state: SkillsState) =>
      state.sync.role === "home" &&
      state.sync.computers[0]?.problems.some((problem) => problem.state === "blocked") === true;
    yield* until(home, (state) => Effect.succeed(blocked(state)));
    assert.isNull(yield* onDisk(laptop, "review"));
    assert.strictEqual(
      yield* laptop.read(".codex/skills/review/SKILL.md"),
      skillText("review", "Mine."),
    );
    yield* laptop.sync.change({
      kind: "replaceBlocked",
      itemId: plan.items.find((item) => item.name === "review")!.itemId,
    });
    yield* has(laptop, "review", skillText("review", "One."));
    assert.isNull(yield* laptop.read(".codex/skills/review/SKILL.md"));
    assert.strictEqual(yield* laptop.read(".codex/skills/.system/builtin/SKILL.md"), "built in");
    assert.strictEqual(yield* onDisk(laptop, "private"), skillText("private", "Private."));
    assert.isNull(yield* onDisk(home, "private"));
    const kept = (yield* laptop.state).deleted.find((entry) => entry.replacedAt !== undefined);
    assert.strictEqual(kept?.name, "review");
  }),
);

test(
  "a linked computer cannot write outside the library or through a link in it",
  Effect.gen(function* () {
    const { home, laptop } = yield* three;
    yield* home.write(".zshrc", "mine");
    yield* home.write("work/tool/SKILL.md", skillText("tool", "Checkout."));
    yield* home.fileSystem.symlink(home.file("work/tool"), home.file(".agents/skills/tool"));
    yield* joinAll(home, laptop);
    const trees = yield* SkillTree.SkillTree;
    const file = (path: string, contents: string) => ({
      path,
      contents: Base64.encode(contents),
      executable: false,
    });
    const link = (path: string, contents: string) => ({
      path,
      contents,
      executable: false,
      link: true as const,
    });
    const push = Effect.fnUntraced(function* (name: string, files: ReadonlyArray<SkillBundleFile>) {
      return yield* Context.get(home.services, SkillLibrary.SkillLibrary).answer({
        protocol: SKILL_SYNC_PROTOCOL,
        environmentId: EnvironmentId.make("laptop"),
        label: "laptop",
        call: "push",
        baseRevision: 0,
        files,
        item: {
          id: SkillItemId.make(`pushed-${name}`),
          kind: "skill",
          name,
          revision: 0,
          hash: yield* trees.bundleHash(files),
          deleted: false,
          scripts: false,
          source: null,
        },
      });
    });
    const answers = [
      yield* push("one", [
        link("p/q/up", "../.."),
        link("out", "p/q/up/../../../.zshrc"),
        file("SKILL.md", "x"),
      ]),
      yield* push("two", [file("SKILL.md", "x"), file(".GIT/config", "x")]),
      yield* push("../../three", [file("SKILL.md", "x")]),
      yield* push("four", [link("SKILL.md", "../../../.zshrc")]),
    ];
    assert.deepStrictEqual(
      answers.map((answer) => answer.answer),
      ["refused", "refused", "refused", "refused"],
    );
    assert.strictEqual(yield* home.read(".zshrc"), "mine");

    yield* save(laptop, "tool", skillText("tool", "From the laptop."));
    yield* until(home, ({ sync }) =>
      Effect.succeed(
        sync.role === "home" &&
          sync.computers[0]?.problems.some((problem) => problem.state === "failed") === true,
      ),
    );
    assert.strictEqual(yield* home.read("work/tool/SKILL.md"), skillText("tool", "Checkout."));
  }).pipe(Effect.provide(SkillTree.layer)),
);

test(
  "instructions land per computer, and an edit to an installed copy comes home",
  Effect.gen(function* () {
    const { home, laptop } = yield* three;
    const claude = ProviderDriverKind.make("claudeAgent");
    yield* laptop.write(".claude/CLAUDE.md", "Old laptop rules.\n");
    yield* home.sync.change({
      kind: "writeInstructions",
      part: { kind: "shared" },
      contents: "Be brief.\n",
      expectedHash: null,
    });
    yield* home.sync.change({
      kind: "writeInstructions",
      part: { kind: "computer", environmentId: EnvironmentId.make("laptop") },
      contents: "This is the laptop.\n",
      expectedHash: null,
    });
    yield* home.sync.change({ kind: "shareInstructions", driver: claude });
    yield* home.sync.change({ kind: "becomeHome" });
    yield* laptop.sync.change({
      kind: "join",
      homeEnvironmentId: EnvironmentId.make("studio"),
      replace: [],
      shareInstructions: [claude],
    });
    const laptopHas = (text: string) =>
      until(laptop, () =>
        laptop.read(".claude/CLAUDE.md").pipe(Effect.map((found) => found === text)),
      );
    yield* laptopHas("Be brief.\n\nThis is the laptop.\n");
    assert.strictEqual(yield* home.read(".claude/CLAUDE.md"), "Be brief.\n");
    yield* laptop.write(
      ".claude/CLAUDE.md",
      "Be brief.\n\nUse plain words.\n\nThis is the laptop.\n",
    );
    yield* laptop.sync.change({ kind: "syncNow" });
    yield* until(home, () =>
      home
        .read(".claude/CLAUDE.md")
        .pipe(Effect.map((text) => text === "Be brief.\n\nUse plain words.\n")),
    );
    yield* laptop.sync.change({ kind: "unshareInstructions", driver: claude });
    assert.strictEqual(yield* laptop.read(".claude/CLAUDE.md"), "Old laptop rules.\n");
  }),
);

test(
  "the home computer can move, and a computer can leave",
  Effect.gen(function* () {
    const { home, laptop, desktop } = yield* three;
    yield* joinAll(home, laptop, desktop);
    yield* save(home, "review", skillText("review", "Two."));
    yield* settled(home, laptop, desktop);
    yield* laptop.sync.change({ kind: "takeOverHome" });
    yield* settled(laptop, home, desktop);
    const history = yield* Context.get(laptop.services, SkillLibrary.SkillLibrary).history({
      subject: { kind: "skill", id: laptop.skill("review") },
    });
    assert.isTrue(history.revisions.some((revision) => revision.reason === "found"));
    yield* save(desktop, "review", skillText("review", "After the move."));
    yield* has(home, "review", skillText("review", "After the move."));
    yield* desktop.sync.change({ kind: "leave" });
    yield* save(laptop, "review", skillText("review", "Without the desktop."));
    yield* has(home, "review", skillText("review", "Without the desktop."));
    assert.strictEqual(yield* onDisk(desktop, "review"), skillText("review", "After the move."));
  }),
);
