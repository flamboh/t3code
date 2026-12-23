import {
  MAX_SKILL_BUNDLE_BYTES,
  MAX_SKILL_BUNDLE_FILES,
  type SkillBundleFile,
  SkillLibraryError,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

export interface TreeFile {
  readonly path: string;
  readonly kind: "file" | "link";
  readonly size: number;
  readonly executable: boolean;
  readonly hash: string;
  readonly modifiedAt: number;
}

export interface Tree {
  readonly files: ReadonlyArray<TreeFile>;
  readonly hash: string;
  readonly truncated: boolean;
}

const SKIPPED_NAMES = new Set([".git", "node_modules", ".DS_Store", "__pycache__"]);
const isSkippedName = (name: string) =>
  [...SKIPPED_NAMES].some((skipped) => skipped.toLowerCase() === name.toLowerCase());
const TEMP_SUFFIX = ".t3-part";
const MAX_CACHED_HASHES = 20_000;

const ioFailed = (message: string) => () => new SkillLibraryError({ reason: "io", message });

export class SkillTree extends Context.Service<
  SkillTree,
  {
    readonly textHash: (contents: string) => Effect.Effect<string>;
    readonly marks: (
      files: ReadonlyArray<SkillBundleFile>,
    ) => Effect.Effect<ReadonlyArray<Pick<TreeFile, "path" | "kind" | "executable" | "hash">>>;
    readonly bundleHash: (files: ReadonlyArray<SkillBundleFile>) => Effect.Effect<string>;
    readonly read: (
      root: string,
      executables?: ReadonlySet<string>,
    ) => Effect.Effect<Option.Option<Tree>, SkillLibraryError>;
    readonly bundle: (
      root: string,
      tree: Tree,
    ) => Effect.Effect<ReadonlyArray<SkillBundleFile>, SkillLibraryError>;
    readonly write: (
      root: string,
      before: Tree | undefined,
      files: ReadonlyArray<SkillBundleFile>,
    ) => Effect.Effect<void, SkillLibraryError>;
    readonly move: (from: string, to: string) => Effect.Effect<void, SkillLibraryError>;
    readonly isLink: (path: string) => Effect.Effect<boolean>;
  }
>()("t3/skills/SkillTree") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const windows = (yield* HostProcess.Platform) === "win32";
  const hashes = new Map<string, { readonly stamp: string; readonly hash: string }>();

  const digest = (bytes: Uint8Array) =>
    crypto.digest(Digest.sha256, bytes).pipe(Effect.map(Hex.encode), Effect.orDie);
  const textHash = (contents: string) => digest(new TextEncoder().encode(contents));

  const treeHash = (
    files: ReadonlyArray<Pick<TreeFile, "path" | "kind" | "executable" | "hash">>,
  ) =>
    textHash(
      files
        .toSorted((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
        .map((file) => JSON.stringify([file.path, file.kind, file.executable, file.hash]))
        .join("\n"),
    );

  const linkTarget = (target: string) => fileSystem.readLink(target).pipe(Effect.option);

  const isLink = (target: string) => linkTarget(target).pipe(Effect.map(Option.isSome));

  const read: SkillTree["Service"]["read"] = Effect.fn("SkillTree.read")(
    function* (root, executables) {
      const rootInfo = yield* fileSystem.stat(root).pipe(
        Effect.asSome,
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeedNone,
        ),
      );
      if (Option.isNone(rootInfo) || rootInfo.value.type !== "Directory") return Option.none();
      const files: Array<TreeFile> = [];
      const pending = [""];
      let truncated = false;
      while (pending.length > 0) {
        const relative = pending.shift()!;
        const names = yield* fileSystem.readDirectory(path.join(root, relative));
        for (const name of names.toSorted()) {
          if (isSkippedName(name) || name.endsWith(TEMP_SUFFIX)) continue;
          const childPath = relative === "" ? name : `${relative}/${name}`;
          const absolute = path.join(root, childPath);
          const link = yield* linkTarget(absolute);
          if (Option.isNone(link)) {
            const info = yield* fileSystem.stat(absolute);
            if (info.type === "Directory") {
              if (pending.length < MAX_SKILL_BUNDLE_FILES) pending.push(childPath);
              else truncated = true;
              continue;
            }
            if (info.type !== "File") continue;
            if (files.length >= MAX_SKILL_BUNDLE_FILES) {
              truncated = true;
              continue;
            }
            const size = Number(info.size);
            const modifiedAt = Option.match(info.mtime, {
              onNone: () => 0,
              onSome: (date) => date.getTime(),
            });
            const stamp = `${size}:${modifiedAt}:${Option.getOrElse(info.ino, () => 0)}`;
            const cached = hashes.get(absolute);
            let hash = cached?.stamp === stamp ? cached.hash : undefined;
            if (hash === undefined) {
              hash =
                size > MAX_SKILL_BUNDLE_BYTES
                  ? yield* textHash(stamp)
                  : yield* fileSystem.readFile(absolute).pipe(Effect.flatMap(digest));
              if (hashes.size >= MAX_CACHED_HASHES) hashes.clear();
              hashes.set(absolute, { stamp, hash });
            }
            files.push({
              path: childPath,
              kind: "file",
              size,
              executable: windows
                ? (executables?.has(childPath) ?? false)
                : (info.mode & 0o111) !== 0,
              hash,
              modifiedAt,
            });
            continue;
          }
          if (files.length >= MAX_SKILL_BUNDLE_FILES) {
            truncated = true;
            continue;
          }
          files.push({
            path: childPath,
            kind: "link",
            size: 0,
            executable: false,
            hash: yield* textHash(link.value),
            modifiedAt: 0,
          });
        }
      }
      if (files.reduce((sum, file) => sum + file.size, 0) > MAX_SKILL_BUNDLE_BYTES) {
        truncated = true;
      }
      return Option.some({ files, hash: yield* treeHash(files), truncated });
    },
    Effect.catchTags({
      PlatformError: () =>
        Effect.fail(
          new SkillLibraryError({ reason: "io", message: "A skill's folder could not be read." }),
        ),
    }),
  );

  const staysInside = (file: string, target: string) => {
    if (path.isAbsolute(target) || /^[a-z]:/i.test(target) || target.startsWith("/")) return false;
    let depth = file.split("/").length - 1;
    for (const part of target.replaceAll("\\", "/").split("/")) {
      if (part === "..") depth -= 1;
      else if (part !== "" && part !== ".") depth += 1;
      if (depth < 0) return false;
    }
    return true;
  };

  const crossesLink = (file: string, target: string, links: ReadonlySet<string>) => {
    const stack = file.split("/").slice(0, -1);
    const parts = target.replaceAll("\\", "/").split("/");
    return parts.some((part, index) => {
      if (part === "" || part === ".") return false;
      if (part === "..") {
        stack.pop();
        return false;
      }
      stack.push(part);
      return index < parts.length - 1 && links.has(stack.join("/").toLowerCase());
    });
  };

  const bundle: SkillTree["Service"]["bundle"] = Effect.fn("SkillTree.bundle")(
    function* (root, tree) {
      if (tree.truncated) {
        return yield* new SkillLibraryError({
          reason: "invalid",
          message: `This skill is over the limit of ${MAX_SKILL_BUNDLE_FILES} files or 4 MB.`,
        });
      }
      return yield* Effect.forEach(tree.files, (file) => {
        const absolute = path.join(root, file.path);
        if (file.kind === "file") {
          return fileSystem.readFile(absolute).pipe(
            Effect.map((contents): SkillBundleFile => ({
              path: file.path,
              contents: Base64.encode(contents),
              executable: file.executable,
            })),
            Effect.mapError(ioFailed(`${file.path} could not be read.`)),
          );
        }
        return fileSystem.readLink(absolute).pipe(
          Effect.mapError(ioFailed(`${file.path} could not be read.`)),
          Effect.filterOrFail(
            (target) => staysInside(file.path, target),
            () =>
              new SkillLibraryError({
                reason: "invalid",
                message: `${file.path} links to something outside the skill's folder.`,
              }),
          ),
          Effect.map((target): SkillBundleFile => ({
            path: file.path,
            contents: target,
            executable: false,
            link: true,
          })),
        );
      });
    },
  );

  const decode = (file: SkillBundleFile) => {
    const decoded = Base64.decode(file.contents);
    return decoded._tag === "Failure"
      ? Effect.fail(
          new SkillLibraryError({ reason: "invalid", message: `${file.path} is damaged.` }),
        )
      : Effect.succeed(decoded.success);
  };

  const marks: SkillTree["Service"]["marks"] = (files) =>
    Effect.forEach(files, (file) =>
      (file.link === true
        ? textHash(file.contents)
        : decode(file).pipe(
            Effect.flatMap(digest),
            Effect.orElseSucceed(() => "damaged"),
          )
      ).pipe(
        Effect.map((hash) => ({
          path: file.path,
          kind: file.link === true ? ("link" as const) : ("file" as const),
          executable: file.executable,
          hash,
        })),
      ),
    );

  const bundleHash: SkillTree["Service"]["bundleHash"] = (files) =>
    marks(files).pipe(Effect.flatMap(treeHash));

  const checked = Effect.fnUntraced(function* (files: ReadonlyArray<SkillBundleFile>) {
    const invalid = (message: string) => new SkillLibraryError({ reason: "invalid", message });
    if (files.length > MAX_SKILL_BUNDLE_FILES) return yield* invalid("Too many files.");
    const seen = new Set<string>();
    const linkPaths = new Set(
      files.filter((file) => file.link === true).map((file) => file.path.toLowerCase()),
    );
    const links = [...linkPaths].map((link) => `${link}/`);
    let bytes = 0;
    const contents = new Map<string, Uint8Array>();
    for (const file of files) {
      const parts = file.path.split("/");
      if (
        path.isAbsolute(file.path) ||
        file.path.includes("\\") ||
        file.path.includes("\0") ||
        parts.some(
          (part) =>
            part === "" ||
            part === "." ||
            part === ".." ||
            isSkippedName(part) ||
            part.toLowerCase().endsWith(TEMP_SUFFIX),
        ) ||
        links.some((link) => file.path.toLowerCase().startsWith(link)) ||
        seen.has(file.path.toLowerCase())
      ) {
        return yield* invalid(`${file.path} is not a safe path inside a skill.`);
      }
      seen.add(file.path.toLowerCase());
      if (file.link === true) {
        if (
          !staysInside(file.path, file.contents) ||
          crossesLink(file.path, file.contents, linkPaths)
        ) {
          return yield* invalid(`${file.path} links to something outside the skill's folder.`);
        }
        continue;
      }
      const decoded = yield* decode(file);
      bytes += decoded.byteLength;
      if (bytes > MAX_SKILL_BUNDLE_BYTES) return yield* invalid("This skill is over 4 MB.");
      contents.set(file.path, decoded);
    }
    return contents;
  });

  const parentsAreFolders = Effect.fnUntraced(function* (root: string, relative: string) {
    const parts = relative.split("/").slice(0, -1);
    let current = root;
    for (const part of parts) {
      current = path.join(current, part);
      if (yield* isLink(current)) {
        yield* fileSystem.remove(current);
      }
    }
  });

  const write: SkillTree["Service"]["write"] = Effect.fn("SkillTree.write")(
    function* (root, before, files) {
      const contents = yield* checked(files);
      yield* fileSystem.makeDirectory(root, { recursive: true });
      const kept = new Set(files.map((file) => file.path));
      const current = new Map((before?.files ?? []).map((file) => [file.path, file]));
      for (const file of before?.files ?? []) {
        if (kept.has(file.path)) continue;
        yield* fileSystem.remove(path.join(root, file.path), { force: true });
        let folder = path.dirname(file.path);
        while (folder !== "." && folder !== "") {
          const left = yield* fileSystem
            .readDirectory(path.join(root, folder))
            .pipe(Effect.orElseSucceed(() => ["kept"]));
          if (left.length > 0) break;
          yield* fileSystem.remove(path.join(root, folder), { recursive: true });
          folder = path.dirname(folder);
        }
      }
      for (const file of files) {
        const absolute = path.join(root, file.path);
        yield* parentsAreFolders(root, file.path);
        yield* fileSystem.makeDirectory(path.dirname(absolute), { recursive: true });
        const existing = current.get(file.path);
        if (file.link === true) {
          if (existing !== undefined) yield* fileSystem.remove(absolute, { force: true });
          yield* fileSystem.symlink(file.contents, absolute);
          continue;
        }
        const bytes = contents.get(file.path)!;
        if (
          existing?.kind === "file" &&
          existing.executable === file.executable &&
          existing.hash === (yield* digest(bytes))
        ) {
          continue;
        }
        const suffix = Hex.encode(yield* random.randomBytes(8).pipe(Effect.orDie));
        const temporary = `${absolute}.${suffix}${TEMP_SUFFIX}`;
        yield* fileSystem.writeFile(temporary, bytes, { flag: "wx" });
        yield* fileSystem.chmod(temporary, file.executable ? 0o755 : 0o644);
        yield* fileSystem.rename(temporary, absolute);
      }
    },
    Effect.catchTags({
      PlatformError: () =>
        Effect.fail(
          new SkillLibraryError({
            reason: "io",
            message: "A skill could not be written. Check the folder's permissions and free space.",
          }),
        ),
    }),
  );

  const move: SkillTree["Service"]["move"] = Effect.fn("SkillTree.move")(
    function* (from, to) {
      yield* fileSystem.makeDirectory(path.dirname(to), { recursive: true });
      yield* fileSystem.rename(from, to).pipe(
        Effect.catchIf(
          () => true,
          () =>
            fileSystem
              .copy(from, to, { preserveTimestamps: true })
              .pipe(Effect.andThen(fileSystem.remove(from, { recursive: true }))),
        ),
      );
    },
    Effect.mapError(ioFailed("A folder could not be moved.")),
  );

  return SkillTree.of({ textHash, marks, bundleHash, read, bundle, write, move, isLink });
});

export const layer = Layer.effect(SkillTree, make);
