import {
  type SkillFileEntry,
  type SkillInstallOutcome,
  SkillLibraryError,
  type SkillPreviewResult,
} from "@t3tools/contracts";
import { STANDARD_SKILL_FOLDER } from "@t3tools/provider-core/server/AgentSkillFolders";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import * as SkillsCli from "./SkillsCli.ts";
import { describeSkill, isScriptPath, skillFolderName } from "./skillText.ts";

const JsonObject = Schema.Record(Schema.String, Schema.Unknown);
type JsonObject = typeof JsonObject.Type;

export interface FetchSkillsInput {
  readonly source: string;
  readonly skills: ReadonlyArray<string>;
  readonly fullDepth?: boolean;
}

export interface FetchedSkill {
  readonly name: string;
  readonly folder: string;
  readonly lockEntry: JsonObject | null;
}

export interface FetchSkillsResult {
  readonly skills: ReadonlyArray<FetchedSkill>;
  readonly notFetched: ReadonlyArray<SkillInstallOutcome>;
}

export interface SkillOrigin {
  readonly key: string;
  readonly source: string;
  readonly reinstall: {
    readonly source: string;
    readonly skill: string;
    readonly fullDepth: boolean;
  } | null;
}

export class SkillInstaller extends Context.Service<
  SkillInstaller,
  {
    readonly preview: (source: string) => Effect.Effect<SkillPreviewResult, SkillLibraryError>;
    readonly fetch: (
      input: FetchSkillsInput,
    ) => Effect.Effect<FetchSkillsResult, SkillLibraryError, Scope.Scope>;
    readonly sources: Effect.Effect<ReadonlyMap<string, SkillOrigin>>;
    readonly sourceOf: (name: string) => Effect.Effect<SkillOrigin | undefined>;
    readonly recordInstalled: (
      skills: ReadonlyArray<FetchedSkill>,
    ) => Effect.Effect<void, SkillLibraryError>;
    readonly forgetInstalled: (name: string) => Effect.Effect<void, SkillLibraryError>;
  }
>()("t3/skills/SkillInstaller") {}

const LockEntry = Schema.Struct({
  source: Schema.String,
  sourceType: Schema.optional(Schema.String),
  sourceUrl: Schema.optional(Schema.String),
  ref: Schema.optional(Schema.String),
  skillPath: Schema.optional(Schema.String),
  skillName: Schema.optional(Schema.String),
});
type LockEntry = typeof LockEntry.Type;
const decodeLockEntry = Schema.decodeUnknownOption(LockEntry);
const decodeJsonObject = Schema.decodeUnknownOption(JsonObject);
const decodeLock = Schema.decodeUnknownOption(Schema.fromJsonString(JsonObject));
const encodeLock = Schema.encodeEffect(fromJsonStringPretty(JsonObject));

const GLOBAL_LOCK_VERSION = 3;
const LOCK_RETRY_DELAY = "50 millis";
const LOCK_ATTEMPTS = 200;
const STALE_LOCK_MS = 5_000;

const MAX_FILES = 500;
const MAX_DIRECTORIES = 200;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules"]);

const isGenericGit = (entry: LockEntry) =>
  entry.sourceType === "git" || entry.sourceType === "gitlab";
const isBareShorthand = (source: string) => !source.includes(":") && !/^[./]/.test(source);

function takesSubpath(source: string, skillPath: string): boolean {
  if (skillPath.includes("#") || /^(?:git@|ssh:\/\/)/.test(source) || source.endsWith(".git")) {
    return false;
  }
  return !/^https?:\/\//.test(source) || URL.parse(source)?.hostname === "github.com";
}

function lockedInstallSource(
  entry: LockEntry,
): { readonly source: string; readonly fullDepth: boolean } | null {
  const github = entry.sourceType === undefined || entry.sourceType === "github";
  const source = github
    ? entry.skillPath === undefined
      ? (entry.sourceUrl ?? entry.source)
      : entry.source
    : (entry.sourceUrl ??
      (isGenericGit(entry) && isBareShorthand(entry.source) ? null : entry.source));
  if (source === null) return null;
  const ref = entry.ref === undefined ? "" : `#${encodeURIComponent(entry.ref)}`;
  const skillPath = entry.skillPath ?? "";
  const folder = skillPath.replaceAll("\\", "/").replace(/(?:^|\/)skill\.md$/i, "");
  // A local entry's source is already the folder it was added from, which `add` can search again.
  const appends = entry.sourceType !== "local" && takesSubpath(source, skillPath);
  return folder !== "" && appends
    ? { source: `${source}/${folder}${ref}`, fullDepth: false }
    : { source: `${source}${ref}`, fullDepth: folder !== "" };
}

const cliFailed = (message: string) => new SkillLibraryError({ reason: "cliFailed", message });
const ioFailed = (message: string) => new SkillLibraryError({ reason: "io", message });

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const cli = yield* SkillsCli.SkillsCli;
  const environment = yield* HostProcess.Environment;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  const home = environment.HOME?.trim() || environment.USERPROFILE?.trim() || "";
  const stateHome = environment.XDG_STATE_HOME?.trim();
  const globalLockPath = stateHome
    ? path.join(stateHome, "skills", ".skill-lock.json")
    : path.join(home, ".agents", ".skill-lock.json");

  const readLock = Effect.fn("SkillInstaller.readLock")(function* (file: string) {
    const text = yield* fileSystem.readFileString(file).pipe(
      Effect.asSome,
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeedNone,
      ),
      Effect.mapError(() => ioFailed(`Couldn't read ${file}.`)),
    );
    if (Option.isNone(text)) return undefined;
    const lock = Option.getOrUndefined(decodeLock(text.value));
    const skills = Option.getOrUndefined(decodeJsonObject(lock?.skills));
    if (lock === undefined || skills === undefined) {
      return yield* ioFailed(`${file} isn't a skills lock file.`);
    }
    return { lock, skills };
  });

  const acquireLock = Effect.fnUntraced(function* (mutex: string) {
    const token = Hex.encode(yield* random.randomBytes(8).pipe(Effect.orDie));
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
      const taken = yield* fileSystem.writeFileString(mutex, token, { flag: "wx" }).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.succeed(false),
        ),
        Effect.mapError(() => ioFailed(`Couldn't lock ${globalLockPath}.`)),
      );
      if (taken) return token;
      const modified = yield* fileSystem.stat(mutex).pipe(
        Effect.map((info) => Option.getOrUndefined(info.mtime)?.getTime()),
        Effect.orElseSucceed(() => undefined),
      );
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      if (modified !== undefined && now - modified > STALE_LOCK_MS) {
        yield* fileSystem.remove(mutex).pipe(Effect.ignore);
      } else {
        yield* Effect.sleep(LOCK_RETRY_DELAY);
      }
    }
    return yield* ioFailed(`Another skills command is using ${globalLockPath}. Try again.`);
  });

  // The CLI takes this same .lock file around its own writes.
  const updateGlobalLock = Effect.fn("SkillInstaller.updateGlobalLock")(function* (
    change: (skills: Record<string, unknown>, now: string) => void,
  ) {
    const mutex = `${globalLockPath}.lock`;
    yield* fileSystem
      .makeDirectory(path.dirname(globalLockPath), { recursive: true })
      .pipe(Effect.mapError(() => ioFailed(`Couldn't create ${path.dirname(globalLockPath)}.`)));
    yield* Effect.acquireUseRelease(
      acquireLock(mutex),
      () =>
        Effect.gen(function* () {
          const current = yield* readLock(globalLockPath);
          const skills = { ...current?.skills };
          change(skills, DateTime.formatIso(yield* DateTime.now));
          const contents = yield* encodeLock({
            version: GLOBAL_LOCK_VERSION,
            ...current?.lock,
            skills,
          }).pipe(Effect.orDie);
          yield* writeFileStringAtomically({
            filePath: globalLockPath,
            contents: `${contents}\n`,
          }).pipe(
            Effect.provide(context),
            Effect.mapError(() => ioFailed(`Couldn't save ${globalLockPath}.`)),
          );
        }),
      (token) =>
        fileSystem.readFileString(mutex).pipe(
          Effect.flatMap((owner) => (owner === token ? fileSystem.remove(mutex) : Effect.void)),
          Effect.ignore,
        ),
    );
  });

  const removeFolderEntries = (skills: Record<string, unknown>, folder: string, keep?: string) => {
    for (const key of Object.keys(skills)) {
      if (key !== keep && skillFolderName(key) === folder) delete skills[key];
    }
  };

  const recordInstalled: SkillInstaller["Service"]["recordInstalled"] = (installed) =>
    updateGlobalLock((skills, now) => {
      for (const { name, folder, lockEntry } of installed) {
        const previous = Option.getOrUndefined(decodeJsonObject(skills[name]));
        removeFolderEntries(skills, path.basename(folder), lockEntry === null ? undefined : name);
        if (lockEntry === null) continue;
        skills[name] = {
          ...lockEntry,
          installedAt: previous?.installedAt ?? now,
          updatedAt: now,
        };
      }
    });

  const forgetInstalled: SkillInstaller["Service"]["forgetInstalled"] = Effect.fn(
    "SkillInstaller.forgetInstalled",
  )(function* (name) {
    if ((yield* sourceOf(name)) === undefined) return;
    yield* updateGlobalLock((skills) => removeFolderEntries(skills, skillFolderName(name)));
  });

  const sources: SkillInstaller["Service"]["sources"] = readLock(globalLockPath).pipe(
    Effect.catch((error) => Effect.logWarning(error.message).pipe(Effect.as(undefined))),
    Effect.map((current) => {
      const origins = new Map<string, SkillOrigin>();
      for (const [key, value] of Object.entries(current?.skills ?? {})) {
        const entry = Option.getOrUndefined(decodeLockEntry(value));
        if (entry === undefined) continue;
        const from = lockedInstallSource(entry);
        origins.set(skillFolderName(key), {
          key,
          source: entry.source,
          reinstall: from === null ? null : { ...from, skill: entry.skillName ?? key },
        });
      }
      return origins;
    }),
    Effect.withSpan("SkillInstaller.sources"),
  );

  const sourceOf: SkillInstaller["Service"]["sourceOf"] = (name) =>
    sources.pipe(Effect.map((origins) => origins.get(skillFolderName(name))));

  // Scratch installs write a project lock; updates in a terminal need the global lock's fields.
  const globalLockEntry = (scratch: string, value: unknown): JsonObject | null => {
    const raw = Option.getOrUndefined(decodeJsonObject(value));
    const entry = Option.getOrUndefined(decodeLockEntry(value));
    if (raw === undefined || entry === undefined || entry.sourceType === "well-known") return null;
    const { computedHash, computedHashScope, ...fields } = raw;
    const source =
      entry.sourceType === "local" ? path.resolve(scratch, entry.source) : entry.source;
    const sourceUrl =
      entry.sourceUrl ??
      (entry.sourceType === "github" && isBareShorthand(source)
        ? `https://github.com/${source}.git`
        : source);
    return {
      ...fields,
      source,
      sourceUrl,
      skillFolderHash:
        computedHashScope === undefined && typeof computedHash === "string" ? computedHash : "",
    };
  };

  const fetch: SkillInstaller["Service"]["fetch"] = Effect.fn("SkillInstaller.fetch")(
    function* (input) {
      const scratch = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-skills-" }).pipe(
        Effect.flatMap(fileSystem.realPath),
        Effect.mapError(() => ioFailed("Couldn't make a folder to read the source.")),
      );
      const results = yield* cli
        .add({
          source: /^~[\\/]/.test(input.source)
            ? path.join(home, input.source.slice(2))
            : input.source,
          skills: input.skills,
          fullDepth: input.fullDepth ?? false,
          cwd: scratch,
        })
        .pipe(Effect.catchTags({ SkillsCliError: (error) => cliFailed(error.message) }));
      const failure = results.find((result) => result.name === undefined && result.error)?.error;
      if (failure?.startsWith("No valid skills found") || results.length === 0) {
        return yield* new SkillLibraryError({
          reason: "noSkills",
          message: "No skills were found in that source.",
        });
      }
      if (failure) return yield* cliFailed(failure);

      const lock = yield* readLock(path.join(scratch, "skills-lock.json")).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      const skills: Array<FetchedSkill> = [];
      const notFetched: Array<SkillInstallOutcome> = [];
      for (const { name = "", status, error, reason } of results) {
        if (status === "installed") {
          skills.push({
            name,
            folder: path.join(scratch, STANDARD_SKILL_FOLDER, skillFolderName(name)),
            lockEntry: globalLockEntry(scratch, lock?.skills[name]),
          });
          continue;
        }
        const detail = error ?? reason;
        notFetched.push({ name, status, ...(detail ? { error: detail } : {}) });
      }
      return { skills, notFetched };
    },
  );

  const listFiles = Effect.fn("SkillInstaller.listFiles")(function* (root: string) {
    const files: Array<SkillFileEntry> = [];
    const pending = [""];
    let directories = 0;
    let truncated = false;
    while (pending.length > 0) {
      const relative = pending.shift() ?? "";
      directories += 1;
      const names = yield* fileSystem
        .readDirectory(path.join(root, relative))
        .pipe(Effect.mapError(() => ioFailed("Couldn't read the skill's files.")));
      for (const name of names.toSorted()) {
        const childPath = relative === "" ? name : `${relative}/${name}`;
        const absolute = path.join(root, childPath);
        const link = yield* fileSystem.readLink(absolute).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (link) continue;
        const info = yield* fileSystem
          .stat(absolute)
          .pipe(Effect.mapError(() => ioFailed("Couldn't read the skill's files.")));
        if (info.type === "Directory") {
          if (SKIPPED_DIRECTORIES.has(name)) continue;
          if (directories + pending.length >= MAX_DIRECTORIES) truncated = true;
          else pending.push(childPath);
          continue;
        }
        if (info.type !== "File") continue;
        if (files.length >= MAX_FILES) return { files, truncated: true };
        const executable = (info.mode & 0o111) !== 0;
        files.push({
          path: childPath,
          size: Number(info.size),
          executable,
          script: executable || isScriptPath(childPath),
        });
      }
    }
    return { files, truncated };
  });

  const preview: SkillInstaller["Service"]["preview"] = Effect.fn("SkillInstaller.preview")(
    function* (source) {
      const { skills } = yield* fetch({ source, skills: ["*"] });
      const items = yield* Effect.forEach(
        skills.toSorted((a, b) => a.folder.localeCompare(b.folder)),
        ({ name, folder }) =>
          Effect.gen(function* () {
            const contents = yield* fileSystem
              .readFileString(path.join(folder, "SKILL.md"))
              .pipe(Effect.orElseSucceed(() => ""));
            const { files, truncated } = yield* listFiles(folder);
            return {
              name,
              folder: path.basename(folder),
              description: describeSkill(contents).description,
              files,
              filesTruncated: truncated,
              scripts: files.some((file) => file.script),
            };
          }),
      );
      return { skills: items };
    },
    Effect.scoped,
  );

  return SkillInstaller.of({
    preview,
    fetch,
    sources,
    sourceOf,
    recordInstalled,
    forgetInstalled,
  });
});

export const layer = Layer.effect(SkillInstaller, make).pipe(Layer.provide(SkillsCli.layer));
