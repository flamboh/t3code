import {
  type EnvironmentId,
  type InstructionsPart,
  type LibrarySkill,
  MAX_SKILL_TEXT_BYTES,
  SKILL_SYNC_PROTOCOL,
  type SkillBundleFile,
  SkillId,
  type SkillInstallInput,
  type SkillInstallOutcome,
  type SkillInstallResult,
  type SkillInstallSource,
  type SkillItemHead,
  SkillItemId,
  SkillLibraryError,
  type SkillLibraryHandover,
  type SkillPreviewInput,
  type SkillPreviewResult,
  type SkillRevision,
  type SkillRevisionId,
  type SkillsChangeInput,
  type SkillsChangeResult,
  type SkillsHistoryInput,
  type SkillsHistoryResult,
  type SkillsReadFileInput,
  type SkillsReadFileResult,
  type SkillsState,
  type SkillSyncAnswer,
  type SkillSyncCall,
  type SkillSyncProblem,
  type SkillSyncState,
} from "@t3tools/contracts";
import {
  agentSkillFolderRoots,
  agentSkillFolders,
  STANDARD_SKILL_FOLDER,
} from "@t3tools/provider-core/server/AgentSkillFolders";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as SkillHomeClient from "./SkillHomeClient.ts";
import * as SkillHistory from "./SkillHistory.ts";
import * as SkillInstaller from "./SkillInstaller.ts";
import * as SkillStore from "./SkillStore.ts";
import { describeSkill, isScriptPath, skillFolderName } from "./skillText.ts";
import * as SkillTree from "./SkillTree.ts";

export type LocalChange = Exclude<
  SkillsChangeInput,
  { readonly kind: "join" | "leave" | "takeOverHome" | "syncNow" }
>;

export class SkillLibrary extends Context.Service<
  SkillLibrary,
  {
    readonly state: (
      connection: Extract<SkillSyncState, { readonly role: "computer" }>["connection"],
      error: string | null,
      problems: ReadonlyArray<SkillSyncProblem>,
    ) => Effect.Effect<SkillsState, SkillLibraryError>;
    readonly poll: Effect.Effect<string, SkillLibraryError>;
    readonly readFile: (
      input: SkillsReadFileInput,
    ) => Effect.Effect<SkillsReadFileResult, SkillLibraryError>;
    readonly history: (input: SkillsHistoryInput) => Effect.Effect<SkillsHistoryResult>;
    readonly change: (input: LocalChange) => Effect.Effect<SkillsChangeResult, SkillLibraryError>;
    readonly preview: (
      input: SkillPreviewInput,
    ) => Effect.Effect<SkillPreviewResult, SkillLibraryError>;
    readonly install: (
      input: SkillInstallInput,
    ) => Effect.Effect<SkillInstallResult, SkillLibraryError>;
    readonly updateSkill: (input: {
      readonly id: SkillId;
      readonly discardEdits: boolean;
    }) => Effect.Effect<SkillsChangeResult, SkillLibraryError>;
    readonly answer: (call: SkillSyncCall) => Effect.Effect<SkillSyncAnswer>;
    readonly computerOnline: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly refreshAgents: Effect.Effect<void>;
  }
>()("t3/skills/SkillLibrary") {}

const fail = (reason: SkillLibraryError["reason"], message: string) =>
  new SkillLibraryError({ reason, message });

export const headOf = (item: SkillStore.Item): SkillItemHead => ({
  id: item.id,
  kind: item.kind,
  name: item.name,
  revision: item.revision,
  hash: item.hash,
  deleted: item.deleted,
  scripts: item.scripts,
  source: item.source,
});

const newSkillText = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n# ${name}\n`;

function renameInFrontmatter(contents: string, name: string): string {
  const match = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/.exec(contents);
  if (match === null) return contents;
  const body = match[2]!;
  if (!/^name[ \t]*:/m.test(body)) return contents;
  return `${match[1]}${body.replace(/^name[ \t]*:.*$/m, `name: ${name}`)}${match[3]}${contents.slice(match[0].length)}`;
}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const store = yield* SkillStore.SkillStore;
  const trees = yield* SkillTree.SkillTree;
  const history = yield* SkillHistory.SkillHistory;
  const installer = yield* SkillInstaller.SkillInstaller;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const home = environment.HOME?.trim() || environment.USERPROFILE?.trim() || "";
  const homeClient = yield* SkillHomeClient.SkillHomeClient;
  const online = new Map<string, number>();
  let missing: ReadonlyArray<string> = [];

  const refreshAgents = providers.getProviders.pipe(
    Effect.flatMap((all) =>
      Effect.forEach(
        all.filter((provider) => provider.enabled),
        (provider) => providers.refreshInstance(provider.instanceId),
        { concurrency: 2, discard: true },
      ),
    ),
    Effect.ignoreCause({ log: true }),
  );

  const observe = Effect.gen(function* () {
    yield* store.composeInstructions;
    const observed = yield* store.observe;
    const recomposed = observed.changed ? yield* store.composeInstructions : false;
    const settled = recomposed ? yield* store.observe : observed;
    const changed = observed.changed || settled.changed;
    if (changed || settled.missing.length !== missing.length) {
      missing = settled.missing;
      yield* store.changed(changed);
    }
    return settled;
  });

  const poll = store.locked(observe).pipe(
    Effect.map(({ locals, settling }) =>
      Object.values(store.state().items)
        .flatMap((item) => {
          const hash = locals.get(item.id)?.tree.hash ?? (item.deleted ? "deleted" : "missing");
          return hash === item.hash && item.name === item.baseName
            ? []
            : [`${item.id}:${item.name}:${hash}:${settling.has(item.id)}`];
        })
        .join("\n"),
    ),
  );

  const alive = () => Object.values(store.state().items).filter((item) => !item.deleted);
  const itemAt = (id: string) =>
    alive().find((item) => item.kind === "skill" && store.locationOf(item) === id);

  const outsideSkills = Effect.gen(function* () {
    const found: Array<{
      readonly folder: string;
      readonly name: string;
      readonly root: string;
    }> = [];
    const libraryReal = yield* fileSystem
      .realPath(store.libraryFolder)
      .pipe(Effect.orElseSucceed(() => store.libraryFolder));
    const owned = new Set(alive().flatMap((item) => (item.kind === "skill" ? [item.name] : [])));
    for (const root of agentSkillFolderRoots()) {
      const absoluteRoot = path.join(home, root);
      const isLibrary = root === STANDARD_SKILL_FOLDER;
      const names = yield* fileSystem
        .readDirectory(absoluteRoot)
        .pipe(Effect.orElseSucceed((): Array<string> => []));
      if (!isLibrary) {
        const real = yield* fileSystem
          .realPath(absoluteRoot)
          .pipe(Effect.orElseSucceed(() => absoluteRoot));
        if (real === libraryReal) continue;
      }
      for (const name of names.filter(SkillStore.isSafeSkillFolder)) {
        if (isLibrary && owned.has(name)) continue;
        const folder = path.join(absoluteRoot, name);
        const real = yield* fileSystem.realPath(folder).pipe(Effect.option);
        if (Option.isNone(real)) continue;
        if (!isLibrary) {
          const own = yield* fileSystem
            .realPath(path.join(store.libraryFolder, name))
            .pipe(Effect.orElseSucceed(() => ""));
          if (real.value === own) continue;
        }
        const isSkill = yield* fileSystem
          .exists(path.join(folder, "SKILL.md"))
          .pipe(Effect.orElseSucceed(() => false));
        if (isSkill) found.push({ folder, name, root });
      }
    }
    return found;
  });

  const readers = (root: string) =>
    agentSkillFolders().flatMap((agent) => (agent.home.includes(root) ? [agent.driver] : []));

  const describe = Effect.fnUntraced(function* (input: {
    readonly folder: string;
    readonly name: string;
    readonly root: string;
    readonly item: SkillStore.Item | null;
    readonly local: SkillStore.Local;
    readonly source: string | undefined;
  }) {
    const linkTarget = yield* fileSystem.readLink(input.folder).pipe(Effect.option);
    const linkedFolders: Array<string> = [];
    const agents = new Set(readers(input.root));
    if (input.item !== null) {
      for (const root of agentSkillFolderRoots()) {
        if (root === STANDARD_SKILL_FOLDER) continue;
        const candidate = path.join(home, root, input.name);
        if (!(yield* fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false)))) {
          continue;
        }
        const same =
          (yield* fileSystem.realPath(candidate).pipe(Effect.orElseSucceed(() => ""))) ===
          (yield* fileSystem.realPath(input.folder).pipe(Effect.orElseSucceed(() => "-")));
        if (!same) continue;
        linkedFolders.push(candidate);
        for (const driver of readers(root)) agents.add(driver);
      }
    }
    const { tree } = input.local;
    const files = tree.files.map((file) => ({
      path: file.path,
      size: file.size,
      executable: file.executable,
      script: file.executable || isScriptPath(file.path),
    }));
    const modified = Math.max(0, ...tree.files.map((file) => file.modifiedAt));
    return {
      id: SkillId.make(input.folder),
      itemId: input.item?.id ?? null,
      name: input.name,
      description: input.local.description,
      folder: input.folder,
      ...(Option.isSome(linkTarget)
        ? { linkTarget: path.resolve(path.dirname(input.folder), linkTarget.value) }
        : {}),
      linkedFolders,
      agents: [...agents],
      hash: tree.hash,
      files,
      filesTruncated: tree.truncated,
      scripts: files.some((file) => file.script),
      words: input.local.words,
      updatedAt: DateTime.formatIso(DateTime.makeUnsafe(modified)),
      ...(input.source === undefined ? {} : { source: input.source }),
      editedSinceInstall:
        input.item?.source != null && input.item.source.installedHash !== tree.hash,
      sameNameIds: [] as ReadonlyArray<SkillId>,
    } satisfies LibrarySkill;
  });

  const conflictView = (conflict: SkillStore.Conflict) => {
    const state = store.state();
    const item = state.items[conflict.itemId];
    const theirs = history.get(conflict.revisionId);
    const ours = item === undefined || item.deleted ? undefined : history.list(conflict.itemId)[0];
    return {
      id: conflict.id,
      itemId: conflict.itemId,
      kind: item?.kind ?? ("skill" as const),
      name: item?.name ?? conflict.name,
      environmentId: conflict.environmentId,
      computer: state.computers[conflict.environmentId]?.label ?? conflict.environmentId,
      at: conflict.at,
      homeRevisionId: ours?.revision.id ?? null,
      theirRevisionId: conflict.revisionId,
      files: [
        ...new Set([
          ...Object.keys(ours?.fileHashes ?? {}),
          ...Object.keys(theirs?.fileHashes ?? {}),
        ]),
      ].filter((file) => ours?.fileHashes[file] !== theirs?.fileHashes[file]),
    };
  };

  const syncState = (
    connection: Extract<SkillSyncState, { readonly role: "computer" }>["connection"],
    error: string | null,
    problems: ReadonlyArray<SkillSyncProblem>,
  ): SkillSyncState => {
    const state = store.state();
    if (state.role === "off") return { role: "off", notice: state.notice };
    if (state.role === "computer" && state.home !== null) {
      return {
        role: "computer",
        home: state.home,
        connection,
        error,
        movedTo: state.movedTo?.environmentId === state.home.environmentId ? null : state.movedTo,
        lastSyncedAt: state.lastSyncedAt,
        problems,
      };
    }
    return {
      role: "home",
      conflicts: Object.values(state.conflicts).map(conflictView),
      computers: Object.entries(state.computers)
        .filter(([, computer]) => !computer.removed)
        .map(([environmentId, computer]) => {
          const reported = new Map<string, SkillSyncProblem>(
            computer.problems.map((problem) => [problem.itemId, problem]),
          );
          for (const conflict of Object.values(state.conflicts)) {
            if (conflict.environmentId !== environmentId) continue;
            reported.set(conflict.itemId, {
              itemId: conflict.itemId,
              name: state.items[conflict.itemId]?.name ?? conflict.name,
              state: "conflict",
            });
          }
          for (const item of Object.values(state.items)) {
            if (reported.has(item.id)) continue;
            const applied = computer.applied[item.id];
            if (item.deleted ? applied === undefined : applied === item.revision) continue;
            reported.set(item.id, { itemId: item.id, name: item.name, state: "waiting" });
          }
          return {
            environmentId: environmentId as EnvironmentId,
            label: computer.label,
            online: (online.get(environmentId) ?? 0) > 0,
            lastSeenAt: computer.lastSeenAt,
            error: computer.error,
            problems: [...reported.values()],
          };
        }),
    };
  };

  const libraryState: SkillLibrary["Service"]["state"] = Effect.fn("SkillLibrary.state")(
    function* (connection, error, problems) {
      const observed = yield* store.locked(observe);
      const sources = yield* installer.sources;
      const state = store.state();
      const skills: Array<LibrarySkill> = [];
      for (const item of alive()) {
        const local = observed.locals.get(item.id);
        if (item.kind !== "skill" || local === undefined) continue;
        skills.push(
          yield* describe({
            folder: store.locationOf(item),
            name: item.name,
            root: STANDARD_SKILL_FOLDER,
            item,
            local,
            source: item.source?.label ?? sources.get(item.name)?.source,
          }),
        );
      }
      for (const outside of yield* outsideSkills) {
        const tree = yield* trees.read(outside.folder);
        if (Option.isNone(tree)) continue;
        const text = Option.getOrElse(
          yield* store.readText(path.join(outside.folder, "SKILL.md")),
          () => "",
        );
        skills.push(
          yield* describe({
            ...outside,
            item: null,
            local: {
              tree: tree.value,
              description: describeSkill(text).description,
              words: text.split(/\s+/).filter((word) => word !== "").length,
            },
            source: undefined,
          }),
        );
      }
      const byName = Map.groupBy(skills, (skill) => skill.name.toLowerCase());
      const texts: Array<SkillsState["instructions"]["texts"][number]> = [];
      const parts: Array<InstructionsPart> = [{ kind: "shared" }];
      for (const item of Object.values(state.items)) {
        const part = item.kind === "instructions" ? SkillStore.partOfKey(item.name) : undefined;
        if (part !== undefined && part.kind !== "shared" && !item.deleted) parts.push(part);
      }
      for (const part of parts) {
        const file = store.locationOf({ kind: "instructions", name: SkillStore.partKey(part) });
        const text = yield* store.readText(file);
        texts.push({
          part,
          itemId: SkillStore.partItemId(part),
          path: file,
          contents: Option.getOrElse(text, () => ""),
          hash: Option.isSome(text) ? yield* trees.textHash(text.value) : null,
        });
      }
      const deleted = Object.values(state.items).flatMap((item) => {
        if (!item.deleted || item.kind !== "skill" || item.deletedAt === null) return [];
        const last = history.list(item.id)[0];
        return last === undefined
          ? []
          : [
              {
                revisionId: last.revision.id,
                name: item.name,
                description: last.description,
                deletedAt: item.deletedAt,
              },
            ];
      });
      const replaced = history.all().flatMap((entry) =>
        entry.subject.startsWith("path:") &&
        entry.fileHashes["SKILL.md"] !== undefined &&
        !alive().some(
          (item) =>
            item.name === entry.revision.name &&
            history
              .list(item.id)
              .some(
                ({ revision }) =>
                  revision.hash === entry.revision.hash && revision.id > entry.revision.id,
              ),
        )
          ? [
              {
                revisionId: entry.revision.id,
                name: entry.revision.name,
                description: entry.description,
                deletedAt: entry.revision.at,
                replacedAt: entry.subject.slice("path:".length),
              },
            ]
          : [],
      );
      return {
        environmentId: store.environmentId,
        computer: yield* store.label,
        libraryFolder: store.libraryFolder,
        skills: skills
          .map((skill) => ({
            ...skill,
            sameNameIds: (byName.get(skill.name.toLowerCase()) ?? []).flatMap((other) =>
              other.id === skill.id ? [] : [other.id],
            ),
          }))
          .toSorted((left, right) => left.name.localeCompare(right.name)),
        deleted: [...deleted, ...replaced].toSorted((left, right) =>
          left.deletedAt < right.deletedAt ? 1 : -1,
        ),
        missing: observed.missing,
        instructions: { texts, targets: yield* store.instructionTargets },
        sync: syncState(connection, error, problems),
      };
    },
  );

  const insideFolder = Effect.fnUntraced(function* (folder: string, file: string) {
    const absolute = path.join(folder, file);
    const root = yield* fileSystem
      .realPath(folder)
      .pipe(Effect.mapError(() => fail("notFound", "That skill is no longer here.")));
    let existing = absolute;
    let real = yield* fileSystem.realPath(existing).pipe(Effect.option);
    while (Option.isNone(real)) {
      if (yield* trees.isLink(existing)) {
        return yield* fail("invalid", `${file} is a broken link.`);
      }
      const parent = path.dirname(existing);
      if (parent === existing) break;
      existing = parent;
      real = yield* fileSystem.realPath(existing).pipe(Effect.option);
    }
    if (
      Option.isNone(real) ||
      (real.value !== root && !real.value.startsWith(`${root}${path.sep}`))
    ) {
      return yield* fail("invalid", `${file} points outside the skill's folder.`);
    }
    return absolute;
  });

  const knownFolder = Effect.fnUntraced(function* (id: SkillId) {
    const item = itemAt(id);
    if (item !== undefined) return store.locationOf(item);
    const outside = (yield* outsideSkills).find((entry) => entry.folder === id);
    if (outside === undefined) return yield* fail("notFound", "That skill is no longer here.");
    return outside.folder;
  });

  const readFile: SkillLibrary["Service"]["readFile"] = Effect.fn("SkillLibrary.readFile")(
    function* (input) {
      const folder =
        input.subject.kind === "skill"
          ? yield* knownFolder(input.subject.id)
          : history.get(input.subject.id) === undefined
            ? yield* fail("notFound", "That version is no longer kept.")
            : history.folder(input.subject.id);
      const file = yield* insideFolder(folder, input.path);
      const info = yield* fileSystem
        .stat(file)
        .pipe(Effect.mapError(() => fail("notFound", `${input.path} is no longer here.`)));
      if (info.type !== "File") return yield* fail("invalid", `${input.path} is not a file.`);
      if (Number(info.size) > MAX_SKILL_TEXT_BYTES) return { contents: null, hash: "" };
      const bytes = yield* fileSystem
        .readFile(file)
        .pipe(Effect.mapError(() => fail("io", `${input.path} could not be read.`)));
      const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
      const binary = text.includes("\0") || text.includes("\uFFFD");
      return {
        contents: binary ? null : text,
        hash: binary ? "" : yield* trees.textHash(text),
      };
    },
  );

  const historyOf: SkillLibrary["Service"]["history"] = (input) =>
    Effect.sync(() => {
      const subject =
        input.subject.kind === "skill"
          ? (itemAt(input.subject.id)?.id ?? `path:${input.subject.id}`)
          : SkillStore.partItemId(input.subject.part);
      return { revisions: history.list(subject).map((entry) => entry.revision) };
    });

  const commit = Effect.fnUntraced(function* (
    item: SkillStore.Item,
    local: SkillStore.Local | null,
  ) {
    const files = local?.tree.files ?? [];
    const next: SkillStore.Item = {
      ...item,
      deleted: local === null,
      deletedAt: local === null ? yield* store.now : null,
      scripts:
        local === null
          ? item.scripts
          : files.some((file) => file.executable || isScriptPath(file.path)),
      executables:
        local === null
          ? item.executables
          : files.filter((file) => file.executable).map((file) => file.path),
    };
    yield* store.update((state) => {
      if (state.role === "computer") {
        return { ...state, items: { ...state.items, [item.id]: next } };
      }
      const generation = state.generation + 1;
      return {
        ...state,
        generation,
        items: {
          ...state.items,
          [item.id]: {
            ...next,
            baseName: item.name,
            revision: generation,
            hash: local?.tree.hash ?? item.hash,
          },
        },
      };
    });
  });

  const freshItem = Effect.fnUntraced(function* (name: string, source: SkillInstallSource | null) {
    return {
      id: yield* store.newItemId,
      kind: "skill",
      name,
      baseName: name,
      revision: 0,
      hash: "",
      deleted: false,
      deletedAt: null,
      scripts: false,
      executables: [],
      source,
    } satisfies SkillStore.Item;
  });

  const nameTaken = (name: string, except?: string) =>
    alive().some(
      (item) =>
        item.kind === "skill" &&
        item.id !== except &&
        item.name.toLowerCase() === name.toLowerCase(),
    );

  const requireFree = Effect.fnUntraced(function* (name: string, except?: string) {
    if (!SkillStore.isSafeSkillFolder(name)) {
      return yield* fail("invalid", "Use letters, numbers and dashes for a skill's name.");
    }
    if (nameTaken(name, except)) {
      return yield* fail("exists", `There is already a skill named ${name}.`);
    }
    const taken = yield* store.occupants(name, true);
    if (taken.length > 0) {
      return yield* fail("exists", `There is already a skill named ${name} at ${taken[0]!.path}.`);
    }
  });

  const requireItem = (id: SkillId) => {
    const item = itemAt(id);
    return item === undefined
      ? Effect.fail(fail("notFound", "That skill is not in the library."))
      : Effect.succeed(item);
  };

  const currentLocal = Effect.fnUntraced(function* (item: SkillStore.Item) {
    const local = yield* store.readLocal(item);
    return Option.isSome(local)
      ? local.value
      : yield* fail("notFound", `${item.name} is no longer here.`);
  });

  const editFiles = Effect.fnUntraced(function* (
    item: SkillStore.Item,
    edit: Effect.Effect<void, SkillLibraryError>,
  ) {
    const kept = yield* store.backUp(item, yield* currentLocal(item), "editedOutside");
    if (Option.isNone(kept)) {
      return yield* fail(
        "invalid",
        `T3 Code can't keep earlier versions of ${item.name}, so it can't be edited here. It is too large or links to something outside its folder.`,
      );
    }
    yield* edit;
    const local = yield* currentLocal(item);
    yield* store.backUp(item, local, "edited");
    yield* commit(item, local);
  });

  const writeText = (file: string, contents: string) =>
    writeFileStringAtomically({ filePath: file, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(() => fail("io", "The file could not be saved.")),
    );

  const checkHash = Effect.fnUntraced(function* (
    file: string,
    expected: string | null,
    label: string,
  ) {
    const text = yield* store.readText(file);
    const hash = Option.isSome(text) ? yield* trees.textHash(text.value) : null;
    if (hash !== expected) {
      return yield* fail("changed", `${label} changed since you opened it.`);
    }
  });

  const restoreFiles = Effect.fnUntraced(function* (
    subject: string,
    name: string,
    files: ReadonlyArray<SkillBundleFile>,
    reason: SkillRevision["reason"],
  ) {
    const state = store.state();
    const existing = state.items[subject];
    const target =
      existing ??
      alive().find((item) => item.kind === "skill" && item.name === name) ??
      (yield* freshItem(name, null));
    const item =
      target.deleted && nameTaken(target.name, target.id)
        ? {
            ...target,
            name: yield* freeName(target.name),
          }
        : target;
    if (item.kind === "skill" && (target.deleted || existing === undefined)) {
      for (const occupant of yield* store.occupants(item.name, target.deleted)) {
        yield* store.setAside(occupant, item.name);
      }
    }
    const local = yield* store.put({ item, files, reason });
    yield* commit(item, local);
    return item;
  });

  const freeName = Effect.fnUntraced(function* (name: string) {
    for (let count = 2; ; count += 1) {
      const candidate = `${name}-${count}`;
      if (nameTaken(candidate)) continue;
      if ((yield* store.occupants(candidate, true)).length === 0) return candidate;
    }
  });

  const slug = (text: string) => skillFolderName(text).replace(/[^a-z0-9-]+/g, "-");

  const dropConflict = (id: string) =>
    store.update((state) =>
      state.conflicts[id] === undefined
        ? state
        : {
            ...state,
            conflicts: Object.fromEntries(
              Object.entries(state.conflicts).filter(([key]) => key !== id),
            ),
          },
    );

  const resolveConflict = Effect.fnUntraced(function* (
    conflictId: string,
    choice: "home" | "computer" | "both",
  ) {
    const conflict = store.state().conflicts[conflictId];
    const item = conflict === undefined ? undefined : store.state().items[conflict.itemId];
    if (conflict === undefined || item === undefined) {
      return yield* fail("notFound", "That conflict was already settled.");
    }
    if (choice !== "home") {
      const theirs = yield* history.files(conflict.revisionId);
      const decodeText = (files: ReadonlyArray<SkillBundleFile>) => {
        const decoded = Base64.decode(files[0]?.contents ?? "");
        return decoded._tag === "Success" ? new TextDecoder().decode(decoded.success) : "";
      };
      if (choice === "computer") {
        const revived = item.deleted
          ? { ...item, name: conflict.name, source: conflict.source }
          : { ...item, source: conflict.source };
        yield* restoreConflictFiles(revived, theirs);
      } else if (item.kind === "instructions") {
        const ours = Option.getOrElse(yield* store.readText(store.locationOf(item)), () => "");
        const joined = `${ours.trimEnd()}\n\n${decodeText(theirs).trim()}\n`;
        yield* restoreConflictFiles(item, [
          {
            path: SkillStore.INSTRUCTIONS_FILE,
            contents: Base64.encode(joined),
            executable: false,
          },
        ]);
      } else if (item.deleted) {
        yield* restoreConflictFiles(
          { ...item, name: conflict.name, source: conflict.source },
          theirs,
        );
      } else {
        const label = store.state().computers[conflict.environmentId]?.label ?? "copy";
        const base = `${item.name}-${slug(label)}`.slice(0, 200);
        const taken = nameTaken(base) || (yield* store.occupants(base, true)).length > 0;
        const copy = yield* freshItem(taken ? yield* freeName(base) : base, conflict.source);
        const local = yield* store.put({ item: copy, files: theirs, reason: "created" });
        yield* commit(copy, local);
      }
    }
    if (choice !== "computer") {
      yield* store.update((state) => {
        const computer = state.computers[conflict.environmentId];
        if (computer === undefined) return state;
        return {
          ...state,
          computers: {
            ...state.computers,
            [conflict.environmentId]: {
              ...computer,
              discard: { ...computer.discard, [conflict.itemId]: conflict.hash },
            },
          },
        };
      });
    }
    yield* dropConflict(conflictId);
  });

  const restoreConflictFiles = Effect.fnUntraced(function* (
    item: SkillStore.Item,
    files: ReadonlyArray<SkillBundleFile>,
  ) {
    const placed =
      item.kind === "skill" && nameTaken(item.name, item.id)
        ? { ...item, name: yield* freeName(item.name) }
        : item;
    if (item.deleted && item.kind === "skill") {
      for (const occupant of yield* store.occupants(placed.name, true)) {
        yield* store.setAside(occupant, placed.name);
      }
    }
    const local = yield* store.put({ item: placed, files, reason: "restored" });
    yield* commit(placed, local);
  });

  const claim = Effect.fnUntraced(function* (id: SkillId) {
    const outside = (yield* outsideSkills).find((entry) => entry.folder === id);
    if (outside === undefined) return yield* fail("notFound", "That skill is no longer here.");
    const tree = yield* trees.read(outside.folder);
    if (Option.isNone(tree)) return yield* fail("notFound", "That skill is no longer here.");
    const files = yield* trees.bundle(outside.folder, tree.value);
    const existing = alive().find((item) => item.kind === "skill" && item.name === outside.name);
    const item = existing ?? (yield* freshItem(outside.name, null));
    const inLibrary = outside.root === STANDARD_SKILL_FOLDER;
    for (const occupant of yield* store.occupants(
      outside.name,
      existing === undefined && !inLibrary,
    )) {
      yield* store.setAside(occupant, outside.name);
    }
    const local = yield* store.put({ item, files, reason: "created" });
    yield* commit(item, local);
    yield* store.update((state) => ({
      ...state,
      notOwned: state.notOwned.filter((name) => name !== item.name),
    }));
    return SkillId.make(store.locationOf(item));
  });

  const apply = Effect.fnUntraced(function* (
    input: LocalChange,
  ): Effect.fn.Return<SkillsChangeResult, SkillLibraryError> {
    switch (input.kind) {
      case "create": {
        yield* requireFree(input.name);
        const item = yield* freshItem(input.name, null);
        const local = yield* store.put({
          item,
          files: [
            {
              path: "SKILL.md",
              contents: Base64.encode(newSkillText(input.name, input.description.trim())),
              executable: false,
            },
          ],
          reason: "created",
        });
        yield* commit(item, local);
        return { id: SkillId.make(store.locationOf(item)) };
      }
      case "rename": {
        const item = yield* requireItem(input.id);
        if (item.name === input.name) return { id: input.id };
        yield* requireFree(input.name, item.id);
        const local = yield* currentLocal(item);
        const files = (yield* store.bundleOf(item, local.tree)).map((file) => {
          if (file.path !== "SKILL.md" || file.link === true) return file;
          const text = Base64.decodeString(file.contents);
          return text._tag === "Failure"
            ? file
            : {
                ...file,
                contents: Base64.encode(renameInFrontmatter(text.success, input.name)),
              };
        });
        const renamed = { ...item, name: input.name };
        const next = yield* store.put({
          item: renamed,
          previousName: item.name,
          files,
          reason: "renamed",
        });
        yield* commit(renamed, next);
        return { id: SkillId.make(store.locationOf(renamed)) };
      }
      case "delete": {
        const item = yield* requireItem(input.id);
        yield* store.take(item, "deleted");
        yield* commit(item, null);
        yield* installer.forgetInstalled(item.name).pipe(Effect.ignoreCause({ log: true }));
        return {};
      }
      case "writeFile": {
        const item = yield* requireItem(input.id);
        const file = yield* insideFolder(store.locationOf(item), input.path);
        yield* checkHash(file, input.expectedHash, input.path);
        yield* editFiles(item, writeText(file, input.contents));
        return { id: input.id, hash: yield* trees.textHash(input.contents) };
      }
      case "moveFile": {
        const item = yield* requireItem(input.id);
        if (input.path === "SKILL.md") {
          return yield* fail("invalid", "Every skill needs its SKILL.md.");
        }
        const folder = store.locationOf(item);
        const from = yield* insideFolder(folder, input.path);
        const to = yield* insideFolder(folder, input.to);
        if (yield* fileSystem.exists(to).pipe(Effect.orElseSucceed(() => true))) {
          return yield* fail("exists", `${input.to} already exists.`);
        }
        yield* editFiles(item, trees.move(from, to));
        return { id: input.id };
      }
      case "deleteFile": {
        const item = yield* requireItem(input.id);
        if (input.path === "SKILL.md") {
          return yield* fail("invalid", "Every skill needs its SKILL.md.");
        }
        const file = yield* insideFolder(store.locationOf(item), input.path);
        yield* editFiles(
          item,
          fileSystem
            .remove(file)
            .pipe(Effect.mapError(() => fail("io", `${input.path} could not be deleted.`))),
        );
        return { id: input.id };
      }
      case "restore": {
        const stored = history.get(input.revisionId);
        if (stored === undefined) return yield* fail("notFound", "That version is no longer kept.");
        if (
          stored.fileHashes["SKILL.md"] === undefined &&
          store.state().items[stored.subject]?.kind !== "instructions"
        ) {
          return yield* fail("invalid", "That version is not a skill.");
        }
        const gone = store.state().items[stored.subject];
        const files = yield* history.files(input.revisionId).pipe(
          Effect.asSome,
          Effect.catchIf(
            (error) => error.reason === "invalid" && gone?.deleted === true,
            () => Effect.succeedNone,
          ),
        );
        if (Option.isNone(files) && gone !== undefined) {
          yield* requireFree(gone.name, gone.id);
          const local = yield* store.placeFolder(gone, history.folder(input.revisionId));
          yield* commit(gone, local);
          return { id: SkillId.make(store.locationOf(gone)) };
        }
        const item = yield* restoreFiles(
          stored.subject,
          stored.revision.name,
          Option.getOrElse(files, () => []),
          "restored",
        );
        return item.kind === "skill" ? { id: SkillId.make(store.locationOf(item)) } : {};
      }
      case "keepOnlyCopy": {
        const item = itemAt(input.id);
        if (item === undefined) return { id: yield* claim(input.id) };
        for (const occupant of yield* store.occupants(item.name, false)) {
          yield* store.setAside(occupant, item.name);
        }
        yield* editFiles(item, Effect.void);
        return { id: input.id };
      }
      case "copyLinkIntoLibrary": {
        const item = yield* requireItem(input.id);
        const location = store.locationOf(item);
        if (!(yield* trees.isLink(location))) return { id: input.id };
        const local = yield* currentLocal(item);
        const files = yield* store.bundleOf(item, local.tree);
        yield* store.backUp(item, local, "editedOutside");
        yield* fileSystem
          .remove(location)
          .pipe(Effect.mapError(() => fail("io", `${location} could not be replaced.`)));
        yield* commit(item, yield* store.put({ item, files, reason: "edited" }));
        return { id: input.id };
      }
      case "addToLibrary": {
        const outside = (yield* outsideSkills).find((entry) => entry.folder === input.id);
        if (outside !== undefined && nameTaken(outside.name)) {
          return yield* fail(
            "exists",
            `The library already has a skill named ${outside.name}. Choose which copy to keep.`,
          );
        }
        return { id: yield* claim(input.id) };
      }
      case "writeInstructions": {
        const key = SkillStore.partKey(input.part);
        if (SkillStore.partOfKey(key) === undefined) {
          return yield* fail("invalid", "Unknown instructions.");
        }
        const id = SkillStore.partItemId(input.part);
        const existing = store.state().items[id];
        const item: SkillStore.Item =
          existing === undefined
            ? {
                ...(yield* freshItem(key, null)),
                id,
                kind: "instructions",
              }
            : existing;
        yield* checkHash(store.locationOf(item), input.expectedHash, "These instructions");
        const local = yield* store.put({
          item,
          files: [
            {
              path: SkillStore.INSTRUCTIONS_FILE,
              contents: Base64.encode(input.contents),
              executable: false,
            },
          ],
          reason: "edited",
        });
        yield* commit(item, local);
        return { hash: yield* trees.textHash(input.contents) };
      }
      case "shareInstructions":
        yield* store.shareInstructions(input.driver);
        return {};
      case "unshareInstructions":
        yield* store.unshareInstructions(input.driver);
        return {};
      case "restoreMissing": {
        for (const item of alive()) {
          if (item.kind !== "skill" || !missing.includes(item.name)) continue;
          const last = history.list(item.id)[0];
          if (last === undefined) continue;
          yield* store.put({
            item,
            files: yield* history.files(last.revision.id),
            reason: "restored",
          });
        }
        return {};
      }
      case "acceptMissing": {
        for (const item of alive()) {
          if (item.kind === "skill" && missing.includes(item.name)) yield* commit(item, null);
        }
        return {};
      }
      case "becomeHome": {
        if (store.state().role === "computer") {
          return yield* fail("sync", "This computer already follows another home computer.");
        }
        yield* store.linkAll;
        yield* store.update((state) => ({ ...state, role: "home", notice: null }));
        return {};
      }
      case "forgetComputer": {
        yield* store.update((state) => {
          const computer = state.computers[input.environmentId];
          if (computer === undefined) return state;
          return {
            ...state,
            computers: {
              ...state.computers,
              [input.environmentId]: { ...computer, removed: true, problems: [], applied: {} },
            },
            conflicts: Object.fromEntries(
              Object.entries(state.conflicts).filter(
                ([, conflict]) => conflict.environmentId !== input.environmentId,
              ),
            ),
          };
        });
        return {};
      }
      case "replaceBlocked": {
        yield* store.update((state) => ({
          ...state,
          allowReplace: [...new Set([...state.allowReplace, input.itemId])],
        }));
        return {};
      }
      case "resolveConflict":
        yield* resolveConflict(input.conflictId, input.choice);
        return {};
    }
  });

  const change: SkillLibrary["Service"]["change"] = Effect.fn("SkillLibrary.change")(
    function* (input) {
      yield* Effect.annotateCurrentSpan({ "skills.change": input.kind });
      const result = yield* store.locked(
        observe.pipe(
          Effect.andThen(apply(input)),
          Effect.tap(() => store.composeInstructions),
        ),
      );
      yield* store.changed(true);
      if (
        ["create", "rename", "delete", "restore", "keepOnlyCopy", "addToLibrary"].includes(
          input.kind,
        )
      ) {
        yield* Effect.forkDetach(refreshAgents);
      }
      return result;
    },
  );

  const preview: SkillLibrary["Service"]["preview"] = Effect.fn("SkillLibrary.preview")(
    function* (input) {
      const sources = yield* installer.sources;
      return yield* installer.preview(input.source).pipe(
        Effect.flatMap((result) =>
          Effect.forEach(result.skills, (skill) =>
            Effect.gen(function* () {
              const item = alive().find(
                (entry) => entry.kind === "skill" && entry.name === skill.folder,
              );
              const taken =
                item !== undefined || (yield* store.occupants(skill.folder, true)).length > 0;
              if (!taken) return skill;
              const label = item?.source?.label ?? sources.get(skill.folder)?.source;
              const same =
                label !== undefined &&
                (label === input.source ||
                  input.source.replace(/\.git$/, "").endsWith(`/${label}`));
              return { ...skill, existing: same ? ("same" as const) : ("different" as const) };
            }),
          ),
        ),
        Effect.map((skills) => ({ skills })),
      );
    },
  );

  const recordSource = Effect.fnUntraced(function* (
    fetched: SkillInstaller.FetchedSkill,
    name: string,
    source: string,
    installedHash: string,
  ) {
    yield* installer.recordInstalled([fetched]).pipe(Effect.ignoreCause({ log: true }));
    const origin = yield* installer.sourceOf(name);
    return {
      key: origin?.reinstall?.skill ?? fetched.name,
      label: origin?.source ?? source,
      source: origin?.reinstall?.source ?? source,
      fullDepth: origin?.reinstall?.fullDepth ?? false,
      installedHash,
    } satisfies SkillInstallSource;
  });

  const install: SkillLibrary["Service"]["install"] = Effect.fn("SkillLibrary.install")(
    function* (input) {
      const outcomes = yield* Effect.scoped(
        Effect.gen(function* () {
          const fetched = yield* installer.fetch({ source: input.source, skills: input.skills });
          return yield* store.locked(
            Effect.gen(function* () {
              yield* observe;
              const results: Array<SkillInstallOutcome> = [...fetched.notFetched];
              for (const skill of fetched.skills) {
                const outcome = yield* installOne(skill, input).pipe(
                  Effect.catchTags({
                    SkillLibraryError: (error) =>
                      Effect.succeed({
                        name: skill.name,
                        status: "failed" as const,
                        error: error.message,
                      }),
                  }),
                );
                results.push(outcome);
              }
              return results;
            }),
          );
        }),
      );
      yield* store.changed(true);
      yield* Effect.forkDetach(refreshAgents);
      return { outcomes };
    },
  );

  const installOne = Effect.fnUntraced(function* (
    skill: SkillInstaller.FetchedSkill,
    input: SkillInstallInput,
  ): Effect.fn.Return<SkillInstallOutcome, SkillLibraryError> {
    const name = path.basename(skill.folder);
    const tree = yield* trees.read(skill.folder);
    if (Option.isNone(tree) || !SkillStore.isSafeSkillFolder(name)) {
      return { name: skill.name, status: "failed", error: "The source has no such skill." };
    }
    const files = yield* trees.bundle(skill.folder, tree.value);
    const existing = alive().find((item) => item.kind === "skill" && item.name === name);
    const occupants = yield* store.occupants(name, existing === undefined);
    const agreed = input.replace.includes(skill.name) || input.replace.includes(name);
    const current = existing === undefined ? Option.none() : yield* store.readLocal(existing);
    const differs = Option.isSome(current) && current.value.tree.hash !== tree.value.hash;
    if ((differs || occupants.length > 0) && !agreed) return { name: skill.name, status: "exists" };
    for (const occupant of occupants) yield* store.setAside(occupant, name);
    const item = existing ?? (yield* freshItem(name, null));
    const local = yield* store.put({ item, files, reason: "installed" });
    const source = yield* recordSource(skill, name, input.source, tree.value.hash);
    yield* commit({ ...item, source }, local);
    return { name: skill.name, status: "installed" };
  });

  const updateSkill: SkillLibrary["Service"]["updateSkill"] = Effect.fn("SkillLibrary.update")(
    function* (input) {
      const item = yield* requireItem(input.id);
      const locked = (yield* installer.sources).get(item.name);
      const source = item.source?.source ?? locked?.reinstall?.source ?? null;
      const key = item.source?.key ?? locked?.reinstall?.skill ?? item.name;
      if (source === null) {
        return yield* fail("notInstalled", "This skill was not installed from a source.");
      }
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const fetched = yield* installer.fetch({
            source,
            skills: [key],
            fullDepth: item.source?.fullDepth ?? locked?.reinstall?.fullDepth ?? false,
          });
          const skill = fetched.skills[0];
          if (skill === undefined) {
            return yield* fail(
              "cliFailed",
              fetched.notFetched[0]?.error ?? "The source no longer has this skill.",
            );
          }
          yield* store.locked(
            Effect.gen(function* () {
              yield* observe;
              const current = yield* requireItem(input.id);
              const local = yield* currentLocal(current);
              const tree = yield* trees.read(skill.folder);
              if (Option.isNone(tree)) return yield* fail("cliFailed", "The source is empty.");
              const edited =
                current.source?.installedHash !== local.tree.hash &&
                tree.value.hash !== local.tree.hash;
              if (edited && !input.discardEdits) {
                return yield* fail(
                  "edited",
                  current.source === null
                    ? "T3 Code can't tell whether you edited this skill since it was installed."
                    : "You edited this skill since it was installed.",
                );
              }
              const files = yield* trees.bundle(skill.folder, tree.value);
              const next = yield* store.put({ item: current, files, reason: "updated" });
              const origin = yield* recordSource(skill, current.name, source, tree.value.hash);
              yield* commit(
                {
                  ...current,
                  source: { ...origin, label: current.source?.label ?? origin.label },
                },
                next,
              );
            }),
          );
          yield* store.changed(true);
          return { id: input.id };
        }),
      );
    },
  );

  const refused = (
    reason: Extract<SkillSyncAnswer, { readonly answer: "refused" }>["reason"],
    message: string,
  ): SkillSyncAnswer => ({ answer: "refused", reason, message });

  const handoverOf = (): SkillLibraryHandover => {
    const state = store.state();
    return {
      libraryId: state.libraryId,
      generation: state.generation,
      items: Object.values(state.items).map(headOf),
      computers: Object.entries(state.computers)
        .filter(([, computer]) => !computer.removed)
        .map(([environmentId, computer]) => ({
          environmentId: environmentId as EnvironmentId,
          label: computer.label,
        })),
    };
  };

  const patchComputer = (
    environmentId: EnvironmentId,
    patch: (
      computer: SkillStore.State["computers"][string],
    ) => SkillStore.State["computers"][string],
  ) =>
    store.update((state) => {
      const computer = state.computers[environmentId];
      return computer === undefined
        ? state
        : { ...state, computers: { ...state.computers, [environmentId]: patch(computer) } };
    });

  const receivePush = Effect.fnUntraced(function* (
    call: Extract<SkillSyncCall, { readonly call: "push" }>,
  ): Effect.fn.Return<SkillSyncAnswer, SkillLibraryError> {
    const observed = yield* observe;
    const incoming = call.item;
    if (
      incoming.kind === "skill"
        ? !SkillStore.isSafeSkillFolder(incoming.name)
        : SkillStore.partOfKey(incoming.name) === undefined ||
          incoming.id !== `instructions:${incoming.name}`
    ) {
      return refused("invalid", `${incoming.name} is not a name the library can use.`);
    }
    if (!incoming.deleted && (yield* trees.bundleHash(call.files)) !== incoming.hash) {
      return refused("invalid", `${incoming.name} arrived damaged.`);
    }
    const conflictId = `${call.environmentId}:${incoming.id}`;
    const head = store.state().items[incoming.id];
    if (observed.settling.has(incoming.id)) return refused("busy", `${incoming.name} is changing.`);
    if (head === undefined) {
      if (incoming.deleted) return { answer: "done" };
      const taken =
        incoming.kind === "skill" &&
        (nameTaken(incoming.name) || (yield* store.occupants(incoming.name, true)).length > 0);
      const name = taken
        ? yield* freeName(`${incoming.name}-${slug(call.label)}`.slice(0, 200))
        : incoming.name;
      const item: SkillStore.Item = {
        ...(yield* freshItem(name, incoming.source)),
        id: SkillItemId.make(incoming.id),
        kind: incoming.kind,
      };
      const local = yield* store.put({ item, files: call.files, reason: "created" });
      yield* commit(item, local);
      return { answer: "accepted", item: headOf(store.state().items[item.id]!) };
    }
    const same =
      head.deleted === incoming.deleted &&
      (incoming.deleted || (head.hash === incoming.hash && head.name === incoming.name));
    if (same) {
      yield* dropConflict(conflictId);
      return { answer: "accepted", item: headOf(head) };
    }
    if (call.baseRevision === head.revision) {
      if (
        !incoming.deleted &&
        head.kind === "skill" &&
        !head.deleted &&
        (yield* trees.isLink(store.locationOf(head)))
      ) {
        return refused(
          "invalid",
          `On ${yield* store.label}, ${head.name} is a link to a folder outside the library. Edit it there, or copy it into the library first.`,
        );
      }
      if (incoming.deleted) {
        yield* store.take(head, "deleted");
        yield* commit(head, null);
      } else {
        const renamed = incoming.name !== head.name;
        const free =
          !renamed ||
          (!nameTaken(incoming.name, head.id) &&
            (yield* store.occupants(incoming.name, true)).length === 0);
        const item = {
          ...head,
          name: free ? incoming.name : head.name,
          source: incoming.source,
        };
        const local = yield* store.put({
          item,
          previousName: head.name,
          files: call.files,
          reason: renamed ? "renamed" : "edited",
        });
        yield* commit(item, local);
      }
      yield* store.composeInstructions;
      yield* dropConflict(conflictId);
      return { answer: "accepted", item: headOf(store.state().items[head.id]!) };
    }
    if (incoming.deleted) return { answer: "conflict" };
    const existing = store.state().conflicts[conflictId];
    if (existing?.hash === incoming.hash) return { answer: "conflict" };
    const contents = call.files.find((file) => file.path === "SKILL.md")?.contents ?? "";
    const decoded = Base64.decodeString(contents);
    const recorded = yield* history.record({
      subject: `conflict:${incoming.id}`,
      name: incoming.name,
      description: decoded._tag === "Success" ? describeSkill(decoded.success).description : "",
      reason: "conflict",
      tree: {
        hash: incoming.hash,
        truncated: false,
        files: yield* Effect.forEach(call.files, (file) =>
          trees.bundleHash([file]).pipe(
            Effect.map((hash) => ({
              path: file.path,
              kind: file.link === true ? ("link" as const) : ("file" as const),
              size: 0,
              executable: file.executable,
              hash,
              modifiedAt: 0,
            })),
          ),
        ),
      },
      files: call.files,
    });
    const at = yield* store.now;
    yield* store.update((state) => ({
      ...state,
      conflicts: {
        ...state.conflicts,
        [conflictId]: {
          id: conflictId,
          itemId: incoming.id,
          environmentId: call.environmentId,
          at,
          name: incoming.name,
          hash: incoming.hash,
          deleted: false,
          revisionId: recorded.revision.id as SkillRevisionId,
          source: incoming.source,
        },
      },
    }));
    return { answer: "conflict" };
  });

  const answerCall = Effect.fnUntraced(function* (
    call: SkillSyncCall,
  ): Effect.fn.Return<SkillSyncAnswer, SkillLibraryError> {
    const label = yield* store.label;
    if (call.protocol !== SKILL_SYNC_PROTOCOL) {
      return refused("tooOld", `${label} runs a T3 Code version that syncs skills differently.`);
    }
    const state = store.state();
    if (state.role === "computer" && state.movedTo !== null) {
      return {
        answer: "moved",
        to: state.movedTo,
        handover: state.movedTo.environmentId === call.environmentId ? handoverOf() : null,
      };
    }
    if (state.role !== "home") {
      return refused("notHome", `${label} is not a home computer for skills.`);
    }
    const computer = state.computers[call.environmentId];
    const joined = computer !== undefined && !computer.removed;
    const joining = call.call === "manifest" ? call.joining : "joined";
    if (!joined && joining === "joined") {
      return computer?.removed === true
        ? refused("removed", `This computer was removed from the library on ${label}.`)
        : refused("notJoined", `This computer has not joined the library on ${label}.`);
    }
    switch (call.call) {
      case "manifest": {
        yield* observe;
        if (joining === "join") {
          yield* store.update((current) => ({
            ...current,
            computers: {
              ...current.computers,
              [call.environmentId]: {
                label: call.label,
                lastSeenAt: null,
                applied: {},
                problems: [],
                error: null,
                removed: false,
                discard: {},
              },
            },
          }));
          yield* store.changed(false);
        }
        const current = store.state();
        return {
          answer: "manifest",
          manifest: {
            libraryId: current.libraryId,
            label,
            generation: current.generation,
            items: Object.values(current.items).map(headOf),
            discard: current.computers[call.environmentId]?.discard ?? {},
            conflicts: Object.fromEntries(
              Object.values(current.conflicts).flatMap((conflict) =>
                conflict.environmentId === call.environmentId
                  ? [[conflict.itemId, conflict.hash]]
                  : [],
              ),
            ),
          },
        };
      }
      case "item": {
        yield* observe;
        const item = store.state().items[call.itemId];
        if (item === undefined) return refused("missing", "The library no longer has that item.");
        if (item.deleted) return { answer: "item", item: headOf(item), files: [] };
        const local = yield* store.readLocal(item);
        if (Option.isNone(local) || local.value.tree.hash !== item.hash) {
          return refused("busy", `${item.name} is changing.`);
        }
        return {
          answer: "item",
          item: headOf(item),
          files: yield* store.bundleOf(item, local.value.tree),
        };
      }
      case "push": {
        const before = state.generation;
        const answer = yield* receivePush(call);
        if (store.state().generation !== before) yield* store.changed(true);
        else yield* store.changed(false);
        return answer;
      }
      case "report": {
        const at = yield* store.now;
        yield* store.update((current) => {
          const known = current.computers[call.environmentId];
          if (known === undefined) return current;
          const caughtUp = (itemId: string) => {
            const applied = call.applied[itemId];
            const item = current.items[itemId];
            return item?.deleted === true
              ? applied === undefined
              : applied !== undefined && applied === item?.revision;
          };
          const waiting = new Set<string>(
            call.problems.flatMap((entry) => (entry.state === "conflict" ? [entry.itemId] : [])),
          );
          return {
            ...current,
            computers: {
              ...current.computers,
              [call.environmentId]: {
                ...known,
                label: call.label,
                lastSeenAt: at,
                applied: call.applied,
                problems: call.problems,
                error: call.error,
                discard: Object.fromEntries(
                  Object.entries(known.discard).filter(([itemId]) => !caughtUp(itemId)),
                ),
              },
            },
            conflicts: Object.fromEntries(
              Object.entries(current.conflicts).filter(
                ([, conflict]) =>
                  conflict.environmentId !== call.environmentId ||
                  waiting.has(conflict.itemId) ||
                  !caughtUp(conflict.itemId),
              ),
            ),
          };
        });
        yield* store.changed(false);
        return { answer: "done" };
      }
      case "leave":
        yield* store.update((current) => ({
          ...current,
          computers: Object.fromEntries(
            Object.entries(current.computers).filter(([id]) => id !== call.environmentId),
          ),
          conflicts: Object.fromEntries(
            Object.entries(current.conflicts).filter(
              ([, conflict]) => conflict.environmentId !== call.environmentId,
            ),
          ),
        }));
        yield* store.changed(false);
        return { answer: "done" };
      case "revisions":
        return {
          answer: "revisions",
          ids: history
            .all()
            .filter((entry) => !entry.subject.startsWith("path:"))
            .map((entry) => entry.revision.id),
        };
      case "revision": {
        const stored = history.get(call.revisionId);
        if (stored === undefined) return refused("missing", "That version is no longer kept.");
        return {
          answer: "revision",
          revision: {
            revision: stored.revision,
            subject: stored.subject,
            description: stored.description,
            files: yield* history.files(call.revisionId),
          },
        };
      }
      case "handover": {
        yield* observe;
        const current = store.state();
        if (!(yield* homeClient.canReach(call.environmentId))) {
          return refused(
            "invalid",
            `Link ${label} to ${call.label} with full access first, so ${label} can follow it.`,
          );
        }
        if (current.generation !== call.generation) {
          return refused("busy", "The library changed while it was being moved. Try again.");
        }
        if (Object.keys(current.conflicts).length > 0) {
          return refused("busy", "Settle the open conflicts before you move the library.");
        }
        const handover = handoverOf();
        const to = { environmentId: call.environmentId, label: call.label };
        yield* store.update((latest) => ({
          ...latest,
          role: "computer",
          home: to,
          movedTo: to,
          computers: {},
        }));
        yield* store.changed(true);
        return { answer: "handover", handover };
      }
    }
  });

  const answer: SkillLibrary["Service"]["answer"] = (call) =>
    store.locked(answerCall(call)).pipe(
      Effect.catchTags({
        SkillLibraryError: (error) => Effect.succeed(refused("io", error.message)),
      }),
      Effect.withSpan("SkillLibrary.answer", { attributes: { "skills.call": call.call } }),
    );

  const computerOnline: SkillLibrary["Service"]["computerOnline"] = (environmentId) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        online.set(environmentId, (online.get(environmentId) ?? 0) + 1);
      }).pipe(Effect.andThen(store.changed(false))),
      () =>
        Effect.gen(function* () {
          online.set(environmentId, Math.max(0, (online.get(environmentId) ?? 1) - 1));
          const at = yield* store.now;
          yield* store.locked(
            patchComputer(environmentId, (computer) => ({ ...computer, lastSeenAt: at })),
          );
          yield* store.changed(false);
        }).pipe(Effect.ignoreCause({ log: true })),
    );

  return SkillLibrary.of({
    state: libraryState,
    poll,
    readFile,
    history: historyOf,
    change,
    preview,
    install,
    updateSkill,
    answer,
    computerOnline,
    refreshAgents,
  });
});

export const layer = Layer.effect(SkillLibrary, make);
