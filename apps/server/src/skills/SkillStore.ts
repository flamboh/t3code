import {
  EnvironmentId,
  type InstructionsPart,
  type ProviderDriverKind,
  type SkillBundleFile,
  SkillInstallSource,
  SkillItemId,
  SkillLibraryError,
  type SkillRevision,
  SkillRevisionId,
  SkillSyncProblem,
} from "@t3tools/contracts";
import {
  agentInstructionFiles,
  agentSkillFolders,
  STANDARD_SKILL_FOLDER,
} from "@t3tools/provider-core/server/AgentSkillFolders";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SkillHistory from "./SkillHistory.ts";
import { describeSkill, isScriptPath } from "./skillText.ts";
import * as SkillTree from "./SkillTree.ts";

const Peer = Schema.Struct({ environmentId: EnvironmentId, label: Schema.String });

export const Item = Schema.Struct({
  id: SkillItemId,
  kind: Schema.Literals(["skill", "instructions"]),
  name: Schema.String,
  baseName: Schema.String,
  revision: Schema.Number,
  hash: Schema.String,
  deleted: Schema.Boolean,
  deletedAt: Schema.NullOr(Schema.String),
  scripts: Schema.Boolean,
  executables: Schema.Array(Schema.String),
  source: Schema.NullOr(SkillInstallSource),
});
export type Item = typeof Item.Type;

export const Conflict = Schema.Struct({
  id: Schema.String,
  itemId: SkillItemId,
  environmentId: EnvironmentId,
  at: Schema.String,
  name: Schema.String,
  hash: Schema.String,
  deleted: Schema.Boolean,
  revisionId: SkillRevisionId,
  source: Schema.NullOr(SkillInstallSource),
});
export type Conflict = typeof Conflict.Type;

const Computer = Schema.Struct({
  label: Schema.String,
  lastSeenAt: Schema.NullOr(Schema.String),
  applied: Schema.Record(Schema.String, Schema.Number),
  problems: Schema.Array(SkillSyncProblem),
  error: Schema.NullOr(Schema.String),
  removed: Schema.Boolean,
  discard: Schema.Record(Schema.String, Schema.String),
});

const AppliedInstructions = Schema.Struct({
  shared: Schema.String,
  provider: Schema.String,
  computer: Schema.String,
  previous: Schema.NullOr(SkillRevisionId),
  previousLink: Schema.NullOr(Schema.String),
});

export const State = Schema.Struct({
  version: Schema.Literal(1),
  libraryId: Schema.String,
  role: Schema.Literals(["off", "home", "computer"]),
  generation: Schema.Number,
  items: Schema.Record(Schema.String, Item),
  computers: Schema.Record(Schema.String, Computer),
  conflicts: Schema.Record(Schema.String, Conflict),
  home: Schema.NullOr(Peer),
  movedTo: Schema.NullOr(Peer),
  writing: Schema.NullOr(
    Schema.Struct({
      itemId: SkillItemId,
      name: Schema.String,
      hash: Schema.String,
      files: Schema.Record(Schema.String, Schema.Array(Schema.NullOr(Schema.String))),
    }),
  ),
  renaming: Schema.NullOr(
    Schema.Struct({ itemId: SkillItemId, from: Schema.String, to: Schema.String }),
  ),
  notOwned: Schema.Array(Schema.String),
  allowReplace: Schema.Array(SkillItemId),
  lastSyncedAt: Schema.NullOr(Schema.String),
  notice: Schema.NullOr(Schema.String),
  targets: Schema.Record(Schema.String, AppliedInstructions),
  shareWhenSynced: Schema.Array(Schema.String),
});
export type State = typeof State.Type;

const decodeState = Schema.decodeUnknownEffect(Schema.fromJsonString(State));
const encodeState = Schema.encodeEffect(Schema.fromJsonString(State));

export const INSTRUCTIONS_FILE = "AGENTS.md";
const MISSING_GRACE_MS = 10_000;
const MASS_MISSING_MIN = 3;

interface PutInput {
  readonly item: Item;
  readonly previousName?: string;
  readonly files: ReadonlyArray<SkillBundleFile>;
  readonly reason: SkillRevision["reason"];
}

export interface Occupant {
  readonly path: string;
  readonly link: boolean;
  readonly broken: boolean;
}

export interface Local {
  readonly tree: SkillTree.Tree;
  readonly description: string;
  readonly words: number;
}

export interface Observation {
  readonly locals: ReadonlyMap<string, Local>;
  readonly settling: ReadonlySet<string>;
  readonly missing: ReadonlyArray<string>;
  readonly changed: boolean;
}

export const partKey = (part: InstructionsPart) =>
  part.kind === "shared"
    ? "shared"
    : part.kind === "provider"
      ? `provider:${part.driver}`
      : `computer:${part.environmentId}`;

export const partItemId = (part: InstructionsPart) =>
  SkillItemId.make(`instructions:${partKey(part)}`);

export function partOfKey(key: string): InstructionsPart | undefined {
  if (key === "shared") return { kind: "shared" };
  const [kind, ...rest] = key.split(":");
  const value = rest.join(":");
  if (!/^[A-Za-z0-9._-]+$/.test(value)) return undefined;
  if (kind === "provider") return { kind, driver: value as ProviderDriverKind };
  if (kind === "computer") return { kind, environmentId: EnvironmentId.make(value) };
  return undefined;
}

export const isSafeSkillFolder = (name: string) =>
  name.length > 0 &&
  name.length <= 255 &&
  !name.startsWith(".") &&
  !name.startsWith("-") &&
  !/[\\/:*?"<>|\p{Cc}]/u.test(name) &&
  !/[. ]$/.test(name);

const joinParts = (parts: ReadonlyArray<string>) => {
  const filled = parts.map((part) => part.trim()).filter((part) => part !== "");
  return filled.length === 0 ? "" : `${filled.join("\n\n")}\n`;
};

export const fileMark = (file: Pick<SkillTree.TreeFile, "hash" | "executable">) =>
  `${file.hash}${file.executable ? "x" : ""}`;

export function isHalfWritten(
  writing: NonNullable<State["writing"]>,
  tree: SkillTree.Tree | undefined,
): boolean {
  if (tree?.hash === writing.hash) return false;
  const found = new Map((tree?.files ?? []).map((file) => [file.path, fileMark(file)]));
  for (const path of found.keys()) if (writing.files[path] === undefined) return false;
  return Object.entries(writing.files).every(([path, marks]) =>
    marks.includes(found.get(path) ?? null),
  );
}

function splitEditedInstructions(
  text: string,
  applied: { readonly shared: string; readonly provider: string; readonly computer: string },
): { readonly part: "shared" | "provider" | "computer"; readonly contents: string } | undefined {
  const edited = text.trim();
  const shared = applied.shared.trim();
  const additions = [
    ["provider", applied.provider.trim()] as const,
    ["computer", applied.computer.trim()] as const,
  ].filter(([, contents]) => contents !== "");
  const suffix = additions.map(([, contents]) => contents).join("\n\n");
  if (suffix === "") return { part: "shared", contents: `${edited}\n` };
  if (edited === suffix || edited.endsWith(`\n\n${suffix}`)) {
    return {
      part: "shared",
      contents: `${edited.slice(0, edited.length - suffix.length).trimEnd()}\n`,
    };
  }
  if (additions.length !== 1) return undefined;
  const prefix = shared === "" ? "" : `${shared}\n\n`;
  if (!edited.startsWith(prefix)) return undefined;
  return { part: additions[0]![0], contents: `${edited.slice(prefix.length)}\n` };
}

const ioError = (message: string) => () => new SkillLibraryError({ reason: "io", message });

export class SkillStore extends Context.Service<
  SkillStore,
  {
    readonly environmentId: EnvironmentId;
    readonly label: Effect.Effect<string>;
    readonly libraryFolder: string;
    readonly locked: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    readonly state: () => State;
    readonly update: (change: (state: State) => State) => Effect.Effect<void, SkillLibraryError>;
    readonly changes: SubscriptionRef.SubscriptionRef<number>;
    readonly homeChanges: SubscriptionRef.SubscriptionRef<number>;
    readonly changed: (homeToo: boolean) => Effect.Effect<void>;
    readonly newItemId: Effect.Effect<SkillItemId>;
    readonly now: Effect.Effect<string>;
    readonly locationOf: (item: Pick<Item, "kind" | "name">) => string;
    readonly readLocal: (
      item: Pick<Item, "kind" | "name" | "executables">,
    ) => Effect.Effect<Option.Option<Local>, SkillLibraryError>;
    readonly bundleOf: (
      item: Pick<Item, "kind" | "name">,
      tree: SkillTree.Tree,
    ) => Effect.Effect<ReadonlyArray<SkillBundleFile>, SkillLibraryError>;
    readonly observe: Effect.Effect<Observation, SkillLibraryError>;
    readonly occupants: (
      name: string,
      includeLibrary: boolean,
    ) => Effect.Effect<ReadonlyArray<Occupant>>;
    readonly setAside: (occupant: Occupant, name: string) => Effect.Effect<void, SkillLibraryError>;
    readonly put: (input: PutInput) => Effect.Effect<Local, SkillLibraryError>;
    readonly linkAll: Effect.Effect<void, SkillLibraryError>;
    readonly take: (
      item: Item,
      reason: SkillRevision["reason"],
    ) => Effect.Effect<void, SkillLibraryError>;
    readonly backUp: (
      item: Pick<Item, "id" | "kind" | "name">,
      local: Local,
      reason: SkillRevision["reason"],
    ) => Effect.Effect<Option.Option<SkillRevisionId>, SkillLibraryError>;
    readonly composeInstructions: Effect.Effect<boolean, SkillLibraryError>;
    readonly shareInstructions: (
      driver: ProviderDriverKind,
    ) => Effect.Effect<void, SkillLibraryError>;
    readonly unshareInstructions: (
      driver: ProviderDriverKind,
    ) => Effect.Effect<void, SkillLibraryError>;
    readonly instructionTargets: Effect.Effect<
      ReadonlyArray<{
        readonly driver: ProviderDriverKind;
        readonly path: string;
        readonly status: "notShared" | "current" | "behind" | "editedElsewhere";
        readonly contents: string | null;
        readonly linkTarget?: string;
      }>,
      SkillLibraryError
    >;
    readonly readText: (path: string) => Effect.Effect<Option.Option<string>, SkillLibraryError>;
    readonly libraryNames: Effect.Effect<ReadonlyArray<string>>;
    readonly placeFolder: (item: Item, from: string) => Effect.Effect<Local, SkillLibraryError>;
  }
>()("t3/skills/SkillStore") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const random = yield* SecureRandom.SecureRandom;
  const config = yield* ServerConfig.ServerConfig;
  const trees = yield* SkillTree.SkillTree;
  const history = yield* SkillHistory.SkillHistory;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const environmentId = (yield* serverEnvironment.getDescriptor).environmentId;
  const home = environment.HOME?.trim() || environment.USERPROFILE?.trim() || "";
  const agentsFolder = path.join(home, ".agents");
  const libraryFolder = path.join(home, STANDARD_SKILL_FOLDER);
  const statePath = path.join(config.stateDir, "skill-library", "state.json");
  const semaphore = yield* Semaphore.make(1);
  const changes = yield* SubscriptionRef.make(0);
  const homeChanges = yield* SubscriptionRef.make(0);
  const missingSince = new Map<string, number>();

  const randomId = random.randomBytes(12).pipe(Effect.map(Hex.encode), Effect.orDie);
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const save = <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
    message: string,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(ioError(message)),
    );

  const stored = yield* fileSystem.readFileString(statePath).pipe(Effect.option);
  const decoded = yield* Option.match(stored, {
    onNone: () => Effect.succeedNone,
    onSome: (text) => decodeState(text).pipe(Effect.option),
  });
  let state: State = Option.getOrElse(decoded, () => ({
    version: 1 as const,
    libraryId: "",
    role: "off" as const,
    generation: 0,
    items: {},
    computers: {},
    conflicts: {},
    home: null,
    movedTo: null,
    writing: null,
    renaming: null,
    notOwned: [],
    allowReplace: [],
    lastSyncedAt: null,
    notice:
      Option.isSome(stored) && stored.value.trim() !== ""
        ? "The saved sync state could not be read, so syncing is off here. Your skills were not changed."
        : null,
    targets: {},
    shareWhenSynced: [],
  }));
  if (Option.isSome(stored) && Option.isNone(decoded)) {
    yield* fileSystem.copyFile(statePath, `${statePath}.unreadable`).pipe(Effect.ignore);
  }
  if (state.libraryId === "") state = { ...state, libraryId: yield* randomId };

  const pinConflicts = () =>
    history.pin(
      new Set([
        ...Object.values(state.conflicts).map((conflict) => conflict.revisionId),
        ...Object.values(state.targets).flatMap((target) => target.previous ?? []),
      ]),
    );
  pinConflicts();

  const update: SkillStore["Service"]["update"] = Effect.fn("SkillStore.update")(
    function* (change) {
      const next = change(state);
      if (next === state) return;
      const contents = yield* encodeState(next).pipe(
        Effect.mapError(ioError("The library's state could not be saved.")),
      );
      yield* save(
        writeFileStringAtomically({ filePath: statePath, contents }),
        "The library's state could not be saved.",
      );
      state = next;
      pinConflicts();
    },
  );

  const changed = (homeToo: boolean) =>
    SubscriptionRef.update(changes, (count) => count + 1).pipe(
      Effect.andThen(
        homeToo ? SubscriptionRef.update(homeChanges, (count) => count + 1) : Effect.void,
      ),
    );

  const locationOf: SkillStore["Service"]["locationOf"] = (item) => {
    if (item.kind === "skill") return path.join(libraryFolder, item.name);
    const part = partOfKey(item.name);
    if (part?.kind === "provider") {
      return path.join(agentsFolder, "instructions", `${part.driver}.md`);
    }
    if (part?.kind === "computer") {
      return path.join(agentsFolder, "instructions", "computers", `${part.environmentId}.md`);
    }
    return path.join(agentsFolder, INSTRUCTIONS_FILE);
  };

  const readText = (file: string) =>
    fileSystem.readFileString(file).pipe(
      Effect.asSome,
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeedNone,
      ),
      Effect.mapError(ioError(`${file} could not be read.`)),
    );

  const countWords = (text: string) => text.split(/\s+/).filter((word) => word !== "").length;

  const textLocal = Effect.fnUntraced(function* (text: string) {
    const files = [
      {
        path: INSTRUCTIONS_FILE,
        kind: "file" as const,
        size: text.length,
        executable: false,
        hash: yield* trees.textHash(text),
        modifiedAt: 0,
      },
    ];
    const hash = yield* trees.bundleHash([
      { path: INSTRUCTIONS_FILE, contents: Base64.encode(text), executable: false },
    ]);
    return {
      tree: { files, hash, truncated: false },
      description: "",
      words: countWords(text),
    } satisfies Local;
  });

  const readLocal: SkillStore["Service"]["readLocal"] = Effect.fn("SkillStore.readLocal")(
    function* (item) {
      const location = locationOf(item);
      if (item.kind === "instructions") {
        const text = yield* readText(location);
        return Option.isNone(text) ? Option.none() : Option.some(yield* textLocal(text.value));
      }
      const tree = yield* trees.read(location, new Set(item.executables));
      if (Option.isNone(tree)) return Option.none();
      const text = yield* readText(path.join(location, "SKILL.md"));
      const contents = Option.getOrElse(text, () => "");
      return Option.some({
        tree: tree.value,
        description: describeSkill(contents).description,
        words: countWords(contents),
      });
    },
  );

  const bundleOf: SkillStore["Service"]["bundleOf"] = (item, tree) =>
    item.kind === "skill"
      ? trees.bundle(locationOf(item), tree)
      : fileSystem.readFileString(locationOf(item)).pipe(
          Effect.mapError(ioError("The instructions could not be read.")),
          Effect.map((text) => [
            { path: INSTRUCTIONS_FILE, contents: Base64.encode(text), executable: false },
          ]),
        );

  const backUp: SkillStore["Service"]["backUp"] = Effect.fn("SkillStore.backUp")(
    function* (item, local, reason) {
      if (local.tree.truncated) return Option.none();
      const files = yield* bundleOf(item, local.tree).pipe(
        Effect.asSome,
        Effect.catchIf(
          (error) => error.reason === "invalid",
          () => Effect.succeedNone,
        ),
      );
      if (Option.isNone(files)) return Option.none();
      const recorded = yield* history.record({
        subject: item.id,
        name: item.name,
        description: local.description,
        reason,
        tree: local.tree,
        files: files.value,
      });
      return Option.some(recorded.revision.id);
    },
  );

  const skillRoots = [...new Set(agentSkillFolders().flatMap((agent) => agent.home))];
  const realPath = (target: string) =>
    fileSystem.realPath(target).pipe(Effect.orElseSucceed(() => null));

  const present = Effect.fnUntraced(function* (target: string) {
    if (yield* trees.isLink(target)) return "link" as const;
    return (yield* fileSystem.exists(target).pipe(Effect.orElseSucceed(() => false)))
      ? ("real" as const)
      : undefined;
  });

  const occupants: SkillStore["Service"]["occupants"] = Effect.fn("SkillStore.occupants")(
    function* (name, includeLibrary) {
      const own = path.join(libraryFolder, name);
      const ownReal = yield* realPath(own);
      const libraryReal = yield* realPath(libraryFolder);
      const found: Array<Occupant> = [];
      if (includeLibrary) {
        const kind = yield* present(own);
        if (kind !== undefined) {
          found.push({ path: own, link: kind === "link", broken: ownReal === null });
        }
      }
      for (const root of skillRoots) {
        const absoluteRoot = path.join(home, root);
        if (absoluteRoot === libraryFolder) continue;
        if ((yield* realPath(absoluteRoot)) === libraryReal && libraryReal !== null) continue;
        const candidate = path.join(absoluteRoot, name);
        const kind = yield* present(candidate);
        if (kind === undefined) continue;
        const real = yield* realPath(candidate);
        if (kind === "link") {
          if (real !== null && real === ownReal) continue;
          if (real === null) {
            const target = yield* fileSystem
              .readLink(candidate)
              .pipe(Effect.orElseSucceed(() => ""));
            if (path.resolve(absoluteRoot, target) === own) continue;
          }
        }
        found.push({ path: candidate, link: kind === "link", broken: real === null });
      }
      return found;
    },
  );

  const setAside: SkillStore["Service"]["setAside"] = Effect.fn("SkillStore.setAside")(
    function* (occupant, name) {
      if (!occupant.link) {
        const info = yield* fileSystem
          .stat(occupant.path)
          .pipe(Effect.mapError(ioError(`${occupant.path} could not be read.`)));
        if (info.type !== "Directory") {
          return yield* new SkillLibraryError({
            reason: "exists",
            message: `${occupant.path} is a file, not a skill. Move it away first.`,
          });
        }
      }
      if (!occupant.broken) {
        const tree = yield* trees.read(occupant.path);
        if (Option.isSome(tree)) {
          const text = yield* readText(path.join(occupant.path, "SKILL.md"));
          const input = {
            subject: `path:${occupant.path}`,
            name,
            description: describeSkill(Option.getOrElse(text, () => "")).description,
            reason: "replaced" as const,
            tree: tree.value,
          };
          if (!occupant.link) {
            yield* history.recordMove({ ...input, from: occupant.path });
            return;
          }
          const files = yield* trees.bundle(occupant.path, tree.value);
          yield* history.record({ ...input, files });
        }
      }
      yield* fileSystem
        .remove(occupant.path, { recursive: !occupant.link })
        .pipe(Effect.mapError(ioError(`${occupant.path} could not be moved away.`)));
    },
  );

  const linkRoots = Effect.gen(function* () {
    const roots = new Set<string>();
    for (const agent of agentSkillFolders()) {
      if (agent.home.length === 0 || agent.home.includes(STANDARD_SKILL_FOLDER)) continue;
      const root = path.join(home, agent.home[0]!);
      if (yield* fileSystem.exists(path.dirname(root)).pipe(Effect.orElseSucceed(() => false))) {
        roots.add(root);
      }
    }
    return [...roots];
  });

  const link = Effect.fnUntraced(function* (name: string) {
    const own = path.join(libraryFolder, name);
    const libraryReal = yield* realPath(libraryFolder);
    for (const root of yield* linkRoots) {
      const target = path.join(root, name);
      if ((yield* present(target)) !== undefined) continue;
      if ((yield* realPath(root)) === libraryReal) continue;
      yield* fileSystem
        .makeDirectory(root, { recursive: true })
        .pipe(
          Effect.andThen(fileSystem.symlink(path.relative(root, own), target)),
          Effect.mapError(ioError(`${name} could not be linked into ${root}.`)),
        );
    }
  });

  const unlink = Effect.fnUntraced(function* (name: string) {
    const own = path.join(libraryFolder, name);
    for (const root of skillRoots) {
      const absoluteRoot = path.join(home, root);
      if (absoluteRoot === libraryFolder) continue;
      const candidate = path.join(absoluteRoot, name);
      const target = yield* fileSystem.readLink(candidate).pipe(Effect.option);
      if (Option.isNone(target)) continue;
      if (path.resolve(absoluteRoot, target.value) !== own) continue;
      yield* fileSystem.remove(candidate).pipe(Effect.ignore);
    }
  });

  const finishPut = Effect.fnUntraced(function* (input: PutInput) {
    const local = yield* readLocal({
      ...input.item,
      executables: input.files.filter((file) => file.executable).map((file) => file.path),
    });
    if (Option.isNone(local)) {
      return yield* new SkillLibraryError({
        reason: "io",
        message: `${input.item.name} is missing right after it was saved.`,
      });
    }
    yield* backUp(input.item, local.value, input.reason);
    return local.value;
  });

  const writeSkill = Effect.fnUntraced(function* (input: PutInput) {
    const { item } = input;
    const before = yield* readLocal(item);
    if (Option.isSome(before)) {
      const kept = yield* backUp(item, before.value, "replaced");
      if (Option.isNone(kept)) {
        return yield* new SkillLibraryError({
          reason: "invalid",
          message: `${item.name} can't be backed up, so it was not replaced. It is too large or links to something outside its folder.`,
        });
      }
    }
    yield* trees.write(locationOf(item), Option.getOrUndefined(before)?.tree, input.files);
    yield* link(item.name);
    return yield* finishPut(input);
  });

  const writeInstructions = Effect.fnUntraced(function* (input: PutInput) {
    const before = yield* readLocal(input.item);
    if (Option.isSome(before)) yield* backUp(input.item, before.value, "replaced");
    const bytes = Base64.decode(input.files[0]?.contents ?? "");
    if (input.files.length !== 1 || bytes._tag === "Failure") {
      return yield* new SkillLibraryError({
        reason: "invalid",
        message: "The instructions are damaged.",
      });
    }
    yield* save(
      writeFileStringAtomically({
        filePath: locationOf(input.item),
        contents: new TextDecoder().decode(bytes.success),
      }),
      "The instructions could not be saved.",
    );
    return yield* finishPut(input);
  });

  const put: SkillStore["Service"]["put"] = Effect.fn("SkillStore.put")(function* (input) {
    const { item } = input;
    if (item.kind === "instructions") return yield* writeInstructions(input);
    const previousName = input.previousName ?? item.name;
    const previous = path.join(libraryFolder, previousName);
    if (previousName === item.name || (yield* present(previous)) === undefined) {
      return yield* writeSkill(input);
    }
    const location = locationOf(item);
    yield* update((current) => ({
      ...current,
      renaming: { itemId: item.id, from: previousName, to: item.name },
    }));
    yield* trees.move(previous, location);
    const local = yield* writeSkill(input).pipe(
      Effect.onError(() =>
        trees
          .move(location, previous)
          .pipe(
            Effect.andThen(update((current) => ({ ...current, renaming: null }))),
            Effect.ignore,
          ),
      ),
    );
    yield* unlink(previousName);
    return local;
  });

  const placeFolder: SkillStore["Service"]["placeFolder"] = Effect.fn("SkillStore.placeFolder")(
    function* (item, from) {
      const location = locationOf(item);
      if ((yield* present(location)) !== undefined) {
        return yield* new SkillLibraryError({
          reason: "exists",
          message: `There is already something at ${location}.`,
        });
      }
      yield* fileSystem
        .copy(from, location, { preserveTimestamps: true })
        .pipe(Effect.mapError(ioError(`${item.name} could not be restored.`)));
      yield* link(item.name);
      return yield* finishPut({ item, files: [], reason: "restored" });
    },
  );

  const take: SkillStore["Service"]["take"] = Effect.fn("SkillStore.take")(
    function* (item, reason) {
      const location = locationOf(item);
      const local = yield* readLocal(item);
      if (Option.isSome(local)) {
        if (item.kind === "skill" && !(yield* trees.isLink(location))) {
          yield* history.recordMove({
            subject: item.id,
            name: item.name,
            description: local.value.description,
            reason,
            tree: local.value.tree,
            from: location,
          });
        } else {
          const files = yield* bundleOf(item, local.value.tree);
          yield* history.record({
            subject: item.id,
            name: item.name,
            description: local.value.description,
            reason,
            tree: local.value.tree,
            files,
          });
          yield* fileSystem
            .remove(location)
            .pipe(Effect.mapError(ioError(`${item.name} could not be removed.`)));
        }
      }
      if (item.kind === "skill") yield* unlink(item.name);
      missingSince.delete(item.id);
    },
  );

  const linkAll = Effect.suspend(() =>
    Effect.forEach(
      Object.values(state.items).filter((item) => item.kind === "skill" && !item.deleted),
      (item) => link(item.name),
      { discard: true },
    ),
  );

  const libraryNames: Effect.Effect<ReadonlyArray<string>> = Effect.gen(function* () {
    const names = yield* fileSystem
      .readDirectory(libraryFolder)
      .pipe(Effect.orElseSucceed((): Array<string> => []));
    return yield* Effect.filter(names.filter(isSafeSkillFolder), (name) =>
      fileSystem
        .exists(path.join(libraryFolder, name, "SKILL.md"))
        .pipe(Effect.orElseSucceed(() => false)),
    );
  });

  const instructionKeys = Effect.gen(function* () {
    const keys = ["shared"];
    const folder = path.join(agentsFolder, "instructions");
    const read = (target: string) =>
      fileSystem.readDirectory(target).pipe(Effect.orElseSucceed((): Array<string> => []));
    for (const name of yield* read(folder)) {
      if (name.endsWith(".md")) keys.push(`provider:${name.slice(0, -3)}`);
    }
    for (const name of yield* read(path.join(folder, "computers"))) {
      if (name.endsWith(".md")) keys.push(`computer:${name.slice(0, -3)}`);
    }
    return keys.filter((key) => partOfKey(key) !== undefined);
  });

  const settleRename = Effect.gen(function* () {
    const { renaming, items } = state;
    if (renaming === null) return;
    const item = items[renaming.itemId];
    const moved =
      item !== undefined &&
      !item.deleted &&
      item.name === renaming.from &&
      (yield* present(path.join(libraryFolder, renaming.from))) === undefined &&
      (yield* present(path.join(libraryFolder, renaming.to))) !== undefined;
    yield* update((current) => ({
      ...current,
      renaming: null,
      items: moved
        ? {
            ...current.items,
            [item.id]: {
              ...item,
              name: renaming.to,
              hash: current.role === "computer" ? item.hash : "renamed",
            },
          }
        : current.items,
    }));
  });

  const observe: SkillStore["Service"]["observe"] = Effect.gen(function* () {
    yield* settleRename;
    const locals = new Map<string, Local>();
    const settling = new Set<string>();
    const at = yield* Clock.currentTimeMillis;
    const authority = state.role !== "computer";
    const alive = Object.values(state.items).filter((item) => !item.deleted);
    const gone: Array<Item> = [];
    for (const item of alive) {
      const read = yield* readLocal(item).pipe(Effect.result);
      if (read._tag === "Failure") {
        settling.add(item.id);
        continue;
      }
      if (Option.isSome(read.success)) {
        locals.set(item.id, read.success.value);
        missingSince.delete(item.id);
        continue;
      }
      if (yield* trees.isLink(locationOf(item))) {
        settling.add(item.id);
        continue;
      }
      const since = missingSince.get(item.id) ?? at;
      missingSince.set(item.id, since);
      if (at - since < MISSING_GRACE_MS || state.writing?.itemId === item.id) settling.add(item.id);
      else gone.push(item);
    }
    const skillCount = alive.filter((item) => item.kind === "skill").length;
    const goneSkills = gone.filter((item) => item.kind === "skill");
    const mass =
      (goneSkills.length > 0 && goneSkills.length === skillCount) ||
      (goneSkills.length >= MASS_MISSING_MIN && goneSkills.length * 2 > skillCount);
    if (mass) for (const item of goneSkills) settling.add(item.id);
    const missing = mass ? goneSkills.map((item) => item.name) : [];

    const items = { ...state.items };
    let generation = state.generation;
    let bumped = false;
    for (const item of alive) {
      const local = locals.get(item.id);
      if (local === undefined || local.tree.hash === item.hash) continue;
      yield* backUp(item, local, "editedOutside");
      if (!authority || state.writing?.itemId === item.id) continue;
      generation += 1;
      bumped = true;
      items[item.id] = {
        ...item,
        revision: generation,
        hash: local.tree.hash,
        scripts: local.tree.files.some((file) => file.executable || isScriptPath(file.path)),
        executables: local.tree.files.filter((file) => file.executable).map((file) => file.path),
      };
    }
    if (authority) {
      const known = new Set(alive.map((item) => `${item.kind}:${item.name}`));
      const found = [
        ...(yield* libraryNames)
          .filter((name) => !state.notOwned.includes(name))
          .map((name) => ({ kind: "skill" as const, name })),
        ...(yield* instructionKeys).map((name) => ({ kind: "instructions" as const, name })),
      ].filter((entry) => !known.has(`${entry.kind}:${entry.name}`));
      for (const entry of found) {
        const local = yield* readLocal({ ...entry, executables: [] }).pipe(
          Effect.orElseSucceed(() => Option.none()),
        );
        if (Option.isNone(local)) continue;
        generation += 1;
        bumped = true;
        const id =
          entry.kind === "skill"
            ? SkillItemId.make(yield* randomId)
            : SkillItemId.make(`instructions:${entry.name}`);
        const files = local.value.tree.files;
        const item: Item = {
          id,
          ...entry,
          baseName: entry.name,
          revision: generation,
          hash: local.value.tree.hash,
          deleted: false,
          deletedAt: null,
          scripts: files.some((file) => file.executable || isScriptPath(file.path)),
          executables: files.filter((file) => file.executable).map((file) => file.path),
          source: null,
        };
        items[id] = item;
        locals.set(id, local.value);
        yield* backUp(item, local.value, "found");
        if (state.role === "home" && item.kind === "skill") yield* link(item.name);
      }
      const deletedAt = yield* now;
      for (const item of gone) {
        if (settling.has(item.id)) continue;
        generation += 1;
        bumped = true;
        items[item.id] = { ...item, revision: generation, deleted: true, deletedAt };
        if (item.kind === "skill") yield* unlink(item.name);
        missingSince.delete(item.id);
      }
      if (bumped) yield* update((current) => ({ ...current, items, generation }));
    }
    return { locals, settling, missing, changed: bumped };
  }).pipe(Effect.withSpan("SkillStore.observe"));

  const instructionText = (part: InstructionsPart) =>
    readText(locationOf({ kind: "instructions", name: partKey(part) })).pipe(
      Effect.map(Option.getOrElse(() => "")),
    );

  const partsFor = (driver: ProviderDriverKind) =>
    Effect.all({
      shared: instructionText({ kind: "shared" }),
      provider: instructionText({ kind: "provider", driver }),
      computer: instructionText({ kind: "computer", environmentId }),
    });

  const composed = (parts: {
    readonly shared: string;
    readonly provider: string;
    readonly computer: string;
  }) => joinParts([parts.shared, parts.provider, parts.computer]);

  const targetPath = (driver: string) => {
    const found = agentInstructionFiles().find((entry) => entry.driver === driver);
    return found === undefined ? undefined : path.join(home, found.path);
  };

  const composeInstructions: SkillStore["Service"]["composeInstructions"] = Effect.gen(
    function* () {
      const folded = new Set<string>();
      for (const [driver, applied] of Object.entries(state.targets)) {
        const file = targetPath(driver);
        if (file === undefined || (yield* trees.isLink(file))) continue;
        const text = yield* readText(file);
        if (Option.isNone(text) || text.value === composed(applied)) continue;
        const edit = splitEditedInstructions(text.value, applied);
        if (edit === undefined) continue;
        const part: InstructionsPart =
          edit.part === "shared"
            ? { kind: "shared" }
            : edit.part === "provider"
              ? { kind: "provider", driver: driver as ProviderDriverKind }
              : { kind: "computer", environmentId };
        if ((yield* instructionText(part)).trim() !== applied[edit.part].trim()) continue;
        yield* save(
          writeFileStringAtomically({
            filePath: locationOf({ kind: "instructions", name: partKey(part) }),
            contents: edit.contents,
          }),
          "An edit to your instructions could not be brought back into the library.",
        );
        yield* update((current) => ({
          ...current,
          targets: {
            ...current.targets,
            [driver]: { ...applied, [edit.part]: edit.contents },
          },
        }));
        folded.add(driver);
      }
      for (const [driver, applied] of Object.entries(state.targets)) {
        const file = targetPath(driver);
        if (file === undefined || (yield* trees.isLink(file))) continue;
        const parts = yield* partsFor(driver as ProviderDriverKind);
        const next = composed(parts);
        const text = yield* readText(file);
        if (next === "" || (Option.isSome(text) && text.value === next)) {
          if (next !== "" && composed(applied) !== next) {
            yield* update((current) => ({
              ...current,
              targets: { ...current.targets, [driver]: { ...applied, ...parts } },
            }));
          }
          continue;
        }
        if (Option.isSome(text) && text.value !== composed(applied) && !folded.has(driver)) {
          continue;
        }
        yield* save(
          writeFileStringAtomically({ filePath: file, contents: next }),
          `${file} could not be saved.`,
        );
        yield* update((current) => ({
          ...current,
          targets: { ...current.targets, [driver]: { ...applied, ...parts } },
        }));
      }
      return folded.size > 0;
    },
  ).pipe(Effect.withSpan("SkillStore.composeInstructions"));

  const recordTarget = Effect.fnUntraced(function* (file: string, text: string) {
    const local = yield* textLocal(text);
    const recorded = yield* history.record({
      subject: `path:${file}`,
      name: path.basename(file),
      description: "",
      reason: "replaced",
      tree: local.tree,
      files: [{ path: INSTRUCTIONS_FILE, contents: Base64.encode(text), executable: false }],
    });
    return recorded.revision.id;
  });

  const shareInstructions: SkillStore["Service"]["shareInstructions"] = Effect.fn(
    "SkillStore.shareInstructions",
  )(function* (driver) {
    const file = targetPath(driver);
    if (file === undefined) {
      return yield* new SkillLibraryError({
        reason: "invalid",
        message: "T3 Code doesn't know where that agent reads its instructions.",
      });
    }
    const parts = yield* partsFor(driver);
    const next = composed(parts);
    if (next === "") {
      return yield* new SkillLibraryError({
        reason: "invalid",
        message: "Write the shared instructions first.",
      });
    }
    const text = yield* readText(file);
    const alreadyShared = state.targets[driver];
    const previous = Option.isSome(text)
      ? yield* recordTarget(file, text.value)
      : (alreadyShared?.previous ?? null);
    const linkTarget = yield* fileSystem.readLink(file).pipe(Effect.option);
    if (Option.isSome(linkTarget)) {
      yield* fileSystem
        .remove(file)
        .pipe(Effect.mapError(ioError(`${file} could not be replaced.`)));
    }
    yield* save(
      writeFileStringAtomically({ filePath: file, contents: next }),
      `${file} could not be saved.`,
    );
    yield* update((current) => ({
      ...current,
      targets: {
        ...current.targets,
        [driver]: {
          ...parts,
          previous: alreadyShared === undefined ? previous : alreadyShared.previous,
          previousLink:
            alreadyShared === undefined ? Option.getOrNull(linkTarget) : alreadyShared.previousLink,
        },
      },
    }));
  });

  const unshareInstructions: SkillStore["Service"]["unshareInstructions"] = Effect.fn(
    "SkillStore.unshareInstructions",
  )(function* (driver) {
    const file = targetPath(driver);
    const applied = state.targets[driver];
    if (file === undefined || applied === undefined) return;
    const text = yield* readText(file);
    if (Option.isSome(text)) yield* recordTarget(file, text.value);
    const removeShared = fileSystem
      .remove(file, { force: true })
      .pipe(Effect.mapError(ioError(`${file} could not be replaced.`)));
    if (applied.previousLink !== null) {
      yield* removeShared;
      yield* fileSystem
        .symlink(applied.previousLink, file)
        .pipe(Effect.mapError(ioError(`${file} could not be linked again.`)));
    } else if (applied.previous === null) {
      yield* removeShared;
    } else {
      const files = yield* history.files(applied.previous);
      const contents = Base64.decode(files[0]?.contents ?? "");
      if (contents._tag === "Success") {
        yield* save(
          writeFileStringAtomically({
            filePath: file,
            contents: new TextDecoder().decode(contents.success),
          }),
          `${file} could not be saved.`,
        );
      }
    }
    yield* update((current) => ({
      ...current,
      targets: Object.fromEntries(
        Object.entries(current.targets).filter(([key]) => key !== driver),
      ),
    }));
  });

  const instructionTargets: SkillStore["Service"]["instructionTargets"] = Effect.gen(function* () {
    const found = [];
    for (const entry of agentInstructionFiles()) {
      const file = path.join(home, entry.path);
      const applied = state.targets[entry.driver];
      const installed = yield* fileSystem
        .exists(path.dirname(file))
        .pipe(Effect.orElseSucceed(() => false));
      if (!installed && applied === undefined) continue;
      const text = yield* readText(file);
      const linkTarget = yield* fileSystem.readLink(file).pipe(Effect.option);
      const parts = yield* partsFor(entry.driver);
      const status =
        applied === undefined
          ? ("notShared" as const)
          : Option.isSome(linkTarget) ||
              (Option.isSome(text) &&
                text.value !== composed(applied) &&
                text.value !== composed(parts))
            ? ("editedElsewhere" as const)
            : Option.isSome(text) && text.value === composed(parts)
              ? ("current" as const)
              : ("behind" as const);
      found.push({
        driver: entry.driver,
        path: file,
        status,
        contents: Option.getOrNull(text),
        ...(Option.isSome(linkTarget) ? { linkTarget: linkTarget.value } : {}),
      });
    }
    return found;
  });

  return SkillStore.of({
    environmentId,
    label: serverEnvironment.getDescriptor.pipe(Effect.map((descriptor) => descriptor.label)),
    libraryFolder,
    locked: semaphore.withPermits(1),
    state: () => state,
    update,
    changes,
    homeChanges,
    changed,
    newItemId: randomId.pipe(Effect.map((id) => SkillItemId.make(id))),
    now,
    locationOf,
    readLocal,
    bundleOf,
    observe,
    occupants,
    setAside,
    put,
    placeFolder,
    linkAll,
    take,
    backUp,
    composeInstructions,
    shareInstructions,
    unshareInstructions,
    instructionTargets,
    readText,
    libraryNames,
  });
});

export const layer = Layer.effect(SkillStore, make);
