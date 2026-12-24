import {
  type SkillBundleFile,
  SkillLibraryError,
  type SkillRevision,
  SkillRevision as SkillRevisionSchema,
  type SkillRevisionBundle,
  SkillRevisionId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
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

import * as ServerConfig from "../config.ts";
import * as SkillTree from "./SkillTree.ts";

const StoredRevision = Schema.Struct({
  revision: SkillRevisionSchema,
  subject: Schema.String,
  description: Schema.String,
  fileHashes: Schema.Record(Schema.String, Schema.String),
  executables: Schema.Array(Schema.String),
});
export type StoredRevision = typeof StoredRevision.Type;

const decodeStored = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredRevision));
const encodeStored = Schema.encodeEffect(Schema.fromJsonString(StoredRevision));

const MAX_REVISIONS_PER_SUBJECT = 50;

export interface RecordInput {
  readonly subject: string;
  readonly name: string;
  readonly description: string;
  readonly reason: SkillRevision["reason"];
  readonly tree: SkillTree.Tree;
  readonly files: ReadonlyArray<SkillBundleFile>;
}

export class SkillHistory extends Context.Service<
  SkillHistory,
  {
    readonly list: (subject: string) => ReadonlyArray<StoredRevision>;
    readonly latest: (subject: string) => StoredRevision | undefined;
    readonly all: () => ReadonlyArray<StoredRevision>;
    readonly get: (id: SkillRevisionId) => StoredRevision | undefined;
    readonly folder: (id: SkillRevisionId) => string;
    readonly record: (input: RecordInput) => Effect.Effect<StoredRevision, SkillLibraryError>;
    readonly recordMove: (
      input: Omit<RecordInput, "files"> & { readonly from: string },
    ) => Effect.Effect<StoredRevision, SkillLibraryError>;
    readonly files: (
      id: SkillRevisionId,
    ) => Effect.Effect<ReadonlyArray<SkillBundleFile>, SkillLibraryError>;
    readonly importBundle: (bundle: SkillRevisionBundle) => Effect.Effect<void, SkillLibraryError>;
    readonly pin: (ids: ReadonlySet<string>) => void;
  }
>()("t3/skills/SkillHistory") {}

const failed = () =>
  new SkillLibraryError({
    reason: "io",
    message: "The skill's history could not be saved, so nothing was changed.",
  });

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const random = yield* SecureRandom.SecureRandom;
  const config = yield* ServerConfig.ServerConfig;
  const trees = yield* SkillTree.SkillTree;
  const root = path.join(config.stateDir, "skill-library", "revisions");
  let pinned: ReadonlySet<string> = new Set();

  const save = <E>(effect: Effect.Effect<void, E, FileSystem.FileSystem | Path.Path>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(failed),
    );

  const loaded = yield* fileSystem.readDirectory(root).pipe(
    Effect.orElseSucceed((): Array<string> => []),
    Effect.flatMap((names) =>
      Effect.forEach(
        names,
        (name) =>
          fileSystem
            .readFileString(path.join(root, name, "meta.json"))
            .pipe(Effect.flatMap(decodeStored), Effect.option),
        { concurrency: 16 },
      ),
    ),
  );
  const newestFirst = (left: StoredRevision, right: StoredRevision) =>
    left.revision.id < right.revision.id ? 1 : left.revision.id > right.revision.id ? -1 : 0;
  let revisions = loaded.flatMap(Option.toArray).toSorted(newestFirst);

  const stampOf = (entry: StoredRevision) => Number(entry.revision.id.slice(0, 15)) || 0;
  let lastStamp = revisions.reduce((latest, entry) => Math.max(latest, stampOf(entry)), 0);
  const newId = Effect.gen(function* () {
    const now = yield* DateTime.now;
    lastStamp = Math.max(lastStamp + 1, DateTime.toEpochMillis(now));
    const suffix = Hex.encode(yield* random.randomBytes(4).pipe(Effect.orDie));
    return {
      id: SkillRevisionId.make(`${String(lastStamp).padStart(15, "0")}-${suffix}`),
      at: DateTime.formatIso(now),
    };
  });

  const folder = (id: SkillRevisionId) => path.join(root, id, "files");
  const list = (subject: string) => revisions.filter((entry) => entry.subject === subject);
  const latest = (subject: string) =>
    revisions.find((entry) => entry.subject === subject && entry.revision.reason !== "conflict");
  const get = (id: SkillRevisionId) => revisions.find((entry) => entry.revision.id === id);

  const describe = Effect.fnUntraced(function* (input: Omit<RecordInput, "files">) {
    const { id, at } = yield* newId;
    const previous = latest(input.subject);
    const fileHashes = Object.fromEntries(
      input.tree.files.map((file) => [file.path, `${file.hash}${file.executable ? "x" : ""}`]),
    );
    const changedFiles = [
      ...new Set([...Object.keys(fileHashes), ...Object.keys(previous?.fileHashes ?? {})]),
    ].filter((file) => fileHashes[file] !== previous?.fileHashes[file]);
    return {
      revision: {
        id,
        at,
        reason: input.reason,
        name: input.name,
        hash: input.tree.hash,
        files: input.tree.files.map((file) => file.path),
        changedFiles,
      },
      subject: input.subject,
      description: input.description,
      fileHashes,
      executables: input.tree.files.filter((file) => file.executable).map((file) => file.path),
    } satisfies StoredRevision;
  });

  const commit = Effect.fnUntraced(function* (stored: StoredRevision) {
    const contents = yield* encodeStored(stored).pipe(Effect.mapError(failed));
    yield* save(
      writeFileStringAtomically({
        filePath: path.join(root, stored.revision.id, "meta.json"),
        contents,
      }),
    );
    lastStamp = Math.max(lastStamp, stampOf(stored));
    revisions = [stored, ...revisions].toSorted(newestFirst);
    const extra = list(stored.subject)
      .slice(MAX_REVISIONS_PER_SUBJECT)
      .filter((entry) => entry !== stored && !pinned.has(entry.revision.id));
    for (const old of extra) {
      yield* fileSystem
        .remove(path.join(root, old.revision.id), { recursive: true })
        .pipe(Effect.ignore);
    }
    if (extra.length > 0) revisions = revisions.filter((entry) => !extra.includes(entry));
    return stored;
  });

  const record: SkillHistory["Service"]["record"] = Effect.fn("SkillHistory.record")(
    function* (input) {
      const previous = latest(input.subject);
      if (
        previous !== undefined &&
        previous.revision.hash === input.tree.hash &&
        previous.revision.name === input.name &&
        previous.revision.reason !== "deleted" &&
        input.reason !== "conflict"
      ) {
        return previous;
      }
      const stored = yield* describe(input);
      yield* trees.write(folder(stored.revision.id), undefined, input.files);
      return yield* commit(stored);
    },
  );

  const recordMove: SkillHistory["Service"]["recordMove"] = Effect.fn("SkillHistory.recordMove")(
    function* (input) {
      const stored = yield* describe(input);
      yield* save(
        fileSystem.makeDirectory(path.join(root, stored.revision.id), { recursive: true }),
      );
      const contents = yield* encodeStored(stored).pipe(Effect.mapError(failed));
      yield* save(
        writeFileStringAtomically({
          filePath: path.join(root, stored.revision.id, "meta.json"),
          contents,
        }),
      );
      yield* trees.move(input.from, folder(stored.revision.id));
      return yield* commit(stored);
    },
  );

  const files: SkillHistory["Service"]["files"] = Effect.fn("SkillHistory.files")(function* (id) {
    const stored = get(id);
    const tree = yield* trees.read(folder(id), new Set(stored?.executables ?? []));
    if (stored === undefined || Option.isNone(tree)) {
      return yield* new SkillLibraryError({
        reason: "notFound",
        message: "That version is no longer kept.",
      });
    }
    return yield* trees.bundle(folder(id), tree.value);
  });

  const importBundle: SkillHistory["Service"]["importBundle"] = Effect.fn(
    "SkillHistory.importBundle",
  )(function* (bundle) {
    if (!/^\d{15}-[0-9a-f]{8}$/.test(bundle.revision.id)) {
      return yield* new SkillLibraryError({ reason: "invalid", message: "Unknown version id." });
    }
    if (get(bundle.revision.id) !== undefined) return;
    yield* trees.write(folder(bundle.revision.id), undefined, bundle.files);
    const tree = yield* trees.read(folder(bundle.revision.id));
    yield* commit({
      revision: bundle.revision,
      subject: bundle.subject,
      description: bundle.description,
      fileHashes: Object.fromEntries(
        Option.match(tree, { onNone: () => [], onSome: (value) => value.files }).map((file) => [
          file.path,
          `${file.hash}${file.executable ? "x" : ""}`,
        ]),
      ),
      executables: bundle.files.filter((file) => file.executable).map((file) => file.path),
    });
  });

  return SkillHistory.of({
    list,
    latest,
    all: () => revisions,
    get,
    folder,
    record,
    recordMove,
    files,
    importBundle,
    pin: (ids) => {
      pinned = ids;
    },
  });
});

export const layer = Layer.effect(SkillHistory, make);
