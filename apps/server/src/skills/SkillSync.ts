import {
  type EnvironmentId,
  SKILL_SYNC_PROTOCOL,
  type SkillItemHead,
  type SkillItemId,
  SkillLibraryError,
  type SkillLibraryHandover,
  type SkillsChangeInput,
  type SkillsChangeResult,
  type SkillsJoinPreviewInput,
  type SkillsJoinPreviewItem,
  type SkillsJoinPreviewResult,
  type SkillsState,
  type SkillSyncAnswer,
  type SkillSyncCall,
  type SkillSyncManifest,
  type SkillSyncProblem,
  type SkillSyncState,
} from "@t3tools/contracts";
import { ProviderDriverKind } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as SkillHistory from "./SkillHistory.ts";
import * as SkillHomeClient from "./SkillHomeClient.ts";
import * as SkillLibrary from "./SkillLibrary.ts";
import * as SkillStore from "./SkillStore.ts";
import { planSync, type SyncStep } from "./skillSyncPlan.ts";
import * as SkillTree from "./SkillTree.ts";

type Connection = Extract<SkillSyncState, { readonly role: "computer" }>["connection"];

interface Status {
  readonly connection: Connection;
  readonly error: string | null;
  readonly problems: ReadonlyArray<SkillSyncProblem>;
}

const POLL_INTERVAL = Duration.seconds(3);
const RECHECK_INTERVAL = Duration.minutes(2);
const UI_RECHECK_INTERVAL = Duration.seconds(10);
const MAX_ROUNDS = 5;
const MAX_RETRY_SECONDS = 30;

export class SkillSync extends Context.Service<
  SkillSync,
  {
    readonly subscribe: Stream.Stream<SkillsState, SkillLibraryError>;
    readonly change: (
      input: SkillsChangeInput,
    ) => Effect.Effect<SkillsChangeResult, SkillLibraryError>;
    readonly previewJoin: (
      input: SkillsJoinPreviewInput,
    ) => Effect.Effect<SkillsJoinPreviewResult, SkillLibraryError>;
    readonly syncNow: Effect.Effect<void, SkillLibraryError>;
  }
>()("t3/skills/SkillSync") {}

const isUsableHead = (head: SkillItemHead) =>
  head.kind === "skill"
    ? SkillStore.isSafeSkillFolder(head.name)
    : SkillStore.partOfKey(head.name) !== undefined && head.id === `instructions:${head.name}`;

const syncError = (message: string) => new SkillLibraryError({ reason: "sync", message });

type Payload<Call extends SkillSyncCall> = Call extends unknown
  ? Omit<Call, "protocol" | "environmentId" | "label">
  : never;

const make = Effect.gen(function* () {
  const store = yield* SkillStore.SkillStore;
  const trees = yield* SkillTree.SkillTree;
  const history = yield* SkillHistory.SkillHistory;
  const library = yield* SkillLibrary.SkillLibrary;
  const client = yield* SkillHomeClient.SkillHomeClient;
  const passing = yield* Semaphore.make(1);
  const watchers = yield* Ref.make(0);
  const status = yield* Ref.make<Status>({ connection: "connecting", error: null, problems: [] });

  const setStatus = Effect.fnUntraced(function* (patch: Partial<Status>) {
    const before = yield* Ref.get(status);
    const next = { ...before, ...patch };
    if (Equal.equals(before, next)) return;
    yield* Ref.set(status, next);
    yield* store.changed(false);
  });

  const ask = Effect.fnUntraced(function* (home: EnvironmentId, payload: Payload<SkillSyncCall>) {
    const call = {
      ...payload,
      protocol: SKILL_SYNC_PROTOCOL,
      environmentId: store.environmentId,
      label: yield* store.label,
    } as SkillSyncCall;
    return yield* client.call(home, call);
  });

  const unexpected = (answer: SkillSyncAnswer) =>
    answer.answer === "refused"
      ? syncError(answer.message)
      : syncError("The home computer gave an answer this version doesn't understand.");

  const blockedReasons = Effect.fnUntraced(function* (manifest: SkillSyncManifest) {
    const state = store.state();
    const blocked = new Map<string, string>();
    for (const head of manifest.items) {
      if (head.deleted) continue;
      const tracked = state.items[head.id];
      const item = tracked?.deleted === true ? undefined : tracked;
      if (head.kind === "instructions") {
        if (item !== undefined || state.allowReplace.includes(head.id)) continue;
        if (SkillStore.partOfKey(head.name) === undefined) {
          blocked.set(head.id, "This version doesn't know these instructions.");
          continue;
        }
        const local = yield* store.readLocal({ ...head, executables: [] });
        if (Option.isSome(local) && local.value.tree.hash !== head.hash) {
          blocked.set(head.id, `This computer has its own ${store.locationOf(head)}.`);
        }
        continue;
      }
      if (!SkillStore.isSafeSkillFolder(head.name)) {
        blocked.set(head.id, "This computer can't use that name for a folder.");
        continue;
      }
      if (item !== undefined && item.name === head.name) {
        if (yield* trees.isLink(store.locationOf(item))) {
          blocked.set(head.id, `${store.locationOf(item)} is now a link to another folder.`);
        }
        continue;
      }
      if (state.allowReplace.includes(head.id)) continue;
      const others = yield* occupantsToMove(head);
      if (others.length > 0) {
        blocked.set(head.id, `Another skill has this name at ${others[0]!.path}.`);
      }
    }
    return blocked;
  });

  const occupantsToMove = Effect.fnUntraced(function* (head: SkillItemHead) {
    const own = store.locationOf(head);
    const occupants = yield* store.occupants(head.name, true);
    return yield* Effect.filter(occupants, (occupant) => {
      if (occupant.path !== own || occupant.link) return Effect.succeed(true);
      return trees
        .read(own)
        .pipe(Effect.map((tree) => Option.isNone(tree) || tree.value.hash !== head.hash));
    });
  });

  const dropItem = (id: string) =>
    store.update((state) => ({
      ...state,
      items: Object.fromEntries(Object.entries(state.items).filter(([key]) => key !== id)),
      writing: state.writing?.itemId === id ? null : state.writing,
    }));

  const setBase = (head: SkillItemHead, local: SkillStore.Local) =>
    store.update((state) => ({
      ...state,
      writing: state.writing?.itemId === head.id ? null : state.writing,
      allowReplace: state.allowReplace.filter((id) => id !== head.id),
      items: {
        ...state.items,
        [head.id]: {
          ...head,
          baseName: head.name,
          hash: local.tree.hash,
          deletedAt: null,
          executables: local.tree.files.filter((file) => file.executable).map((file) => file.path),
        },
      },
    }));

  const settleWriting = Effect.fnUntraced(function* (observed: SkillStore.Observation) {
    const { writing, items } = store.state();
    if (writing === null) return;
    const item = items[writing.itemId];
    const tree = observed.locals.get(writing.itemId)?.tree;
    const moved =
      item?.kind === "skill" && item.name !== writing.name
        ? yield* trees.read(store.locationOf({ kind: "skill", name: writing.name }))
        : Option.none();
    if (Option.isSome(moved) || SkillStore.isHalfWritten(writing, tree)) return;
    yield* store.update((state) => ({ ...state, writing: null }));
  });

  const localHashOf = Effect.fnUntraced(function* (item: SkillStore.Item | undefined) {
    if (item === undefined || item.deleted) return null;
    const local = yield* store.readLocal(item);
    return Option.isSome(local) ? local.value.tree.hash : null;
  });

  const problemOf = (
    item: { readonly id: SkillItemId; readonly name: string },
    state: SkillSyncProblem["state"],
    reason?: string,
  ): SkillSyncProblem => ({
    itemId: item.id,
    name: item.name,
    state,
    ...(reason === undefined ? {} : { reason }),
  });

  const pull = Effect.fnUntraced(function* (
    home: EnvironmentId,
    step: Extract<SyncStep, { readonly kind: "pull" }>,
  ) {
    const answer = yield* ask(home, { call: "item", itemId: step.head.id });
    if (answer.answer === "refused" && (answer.reason === "busy" || answer.reason === "missing")) {
      return problemOf(step.head, "waiting", answer.message);
    }
    if (answer.answer !== "item") return yield* unexpected(answer);
    const head = answer.item;
    if (head.deleted) return undefined;
    if (head.id !== step.head.id || !isUsableHead(head) || head.kind !== step.head.kind) {
      return problemOf(
        step.head,
        "failed",
        "The home computer sent a name this computer can't use.",
      );
    }
    if ((yield* trees.bundleHash(answer.files)) !== head.hash) {
      return problemOf(head, "failed", "It arrived damaged.");
    }
    return yield* store.locked(
      Effect.gen(function* () {
        const state = store.state();
        const tracked = state.items[head.id];
        const item = tracked?.deleted === true ? undefined : tracked;
        if ((yield* localHashOf(item)) !== step.localHash) return problemOf(head, "waiting");
        if (head.kind === "skill" && item?.name !== head.name) {
          const occupants = yield* occupantsToMove(head);
          if (occupants.length > 0 && !state.allowReplace.includes(head.id)) {
            return problemOf(
              head,
              "blocked",
              `Another skill has this name at ${occupants[0]!.path}.`,
            );
          }
          for (const occupant of occupants) yield* store.setAside(occupant, head.name);
        }
        if (item !== undefined) {
          const before = yield* store.readLocal(item);
          const files: Record<string, Array<string | null>> = {};
          for (const file of Option.isSome(before) ? before.value.tree.files : []) {
            files[file.path] = [SkillStore.fileMark(file), null];
          }
          for (const file of yield* trees.marks(answer.files)) {
            files[file.path] = [files[file.path]?.[0] ?? null, SkillStore.fileMark(file)];
          }
          yield* store.update((current) => ({
            ...current,
            writing: { itemId: head.id, name: head.name, hash: head.hash, files },
          }));
        }
        const local = yield* store.put({
          item: {
            ...head,
            baseName: head.name,
            deletedAt: null,
            executables: item?.executables ?? [],
          },
          ...(item === undefined ? {} : { previousName: item.name }),
          files: answer.files,
          reason: "synced",
        });
        yield* setBase(head, local);
        return undefined;
      }),
    );
  });

  const remove = (step: Extract<SyncStep, { readonly kind: "remove" }>) =>
    store.locked(
      Effect.gen(function* () {
        const item = store.state().items[step.head.id];
        if (item === undefined) return undefined;
        if ((yield* localHashOf(item)) !== step.localHash) return problemOf(step.head, "waiting");
        if (!item.deleted) yield* store.take(item, "deleted");
        yield* dropItem(item.id);
        return undefined;
      }),
    );

  const push = Effect.fnUntraced(function* (
    home: EnvironmentId,
    step: Extract<SyncStep, { readonly kind: "push" }>,
  ) {
    const outgoing = yield* store.locked(
      Effect.gen(function* () {
        const item = store.state().items[step.item.id];
        if (item === undefined) return undefined;
        const local = item.deleted ? Option.none() : yield* store.readLocal(item);
        const files = Option.isSome(local) ? yield* store.bundleOf(item, local.value.tree) : [];
        const head: SkillItemHead = {
          ...SkillLibrary.headOf(item),
          deleted: Option.isNone(local),
          hash: Option.isSome(local) ? local.value.tree.hash : item.hash,
        };
        return { head, files };
      }),
    );
    if (outgoing === undefined) return undefined;
    const { head, files } = outgoing;
    const answer = yield* ask(home, {
      call: "push",
      item: head,
      baseRevision: step.baseRevision,
      files,
    });
    if (answer.answer === "conflict") {
      return head.deleted ? undefined : problemOf(head, "conflict");
    }
    if (answer.answer === "refused" && answer.reason === "busy") {
      return problemOf(head, "waiting", answer.message);
    }
    if (answer.answer === "refused" && (answer.reason === "invalid" || answer.reason === "io")) {
      return problemOf(head, "failed", answer.message);
    }
    if (answer.answer === "done") {
      yield* store.locked(dropItem(head.id));
      return undefined;
    }
    if (answer.answer !== "accepted") return yield* unexpected(answer);
    const accepted = answer.item;
    yield* store.locked(
      Effect.gen(function* () {
        if (accepted.deleted) {
          if (store.state().items[head.id]?.deleted !== false) return yield* dropItem(head.id);
          const back = yield* localHashOf(store.state().items[head.id]);
          if (back === null) return yield* dropItem(head.id);
        }
        yield* store.update((state) => {
          const item = state.items[head.id];
          if (item === undefined) return state;
          const renamed = accepted.name !== head.name;
          return {
            ...state,
            items: {
              ...state.items,
              [head.id]: {
                ...item,
                hash: head.hash,
                baseName: head.name,
                revision: renamed ? accepted.revision - 1 : accepted.revision,
                source: accepted.source,
              },
            },
          };
        });
      }),
    );
    return undefined;
  });

  const runStep = (home: EnvironmentId, step: SyncStep) => {
    switch (step.kind) {
      case "pull":
        return pull(home, step);
      case "remove":
        return remove(step);
      case "push":
        return push(home, step);
      case "adopt":
        return store.locked(
          Effect.gen(function* () {
            const item = store.state().items[step.head.id];
            const local = item === undefined ? Option.none() : yield* store.readLocal(item);
            if (Option.isSome(local) && local.value.tree.hash === step.head.hash) {
              yield* setBase(step.head, local.value);
            }
            return undefined;
          }),
        );
      case "disown":
        return store.locked(dropItem(step.item.id)).pipe(Effect.as(undefined));
      case "problem":
        return Effect.succeed(step.problem);
    }
  };

  const finishTakeover = (handover: SkillLibraryHandover, previous: SkillStore.State["home"]) =>
    store.locked(
      Effect.gen(function* () {
        if (!handover.items.every(isUsableHead)) {
          return yield* syncError("The home computer sent names this computer can't use.");
        }
        const owned = new Set(handover.items.flatMap((head) => (head.deleted ? [] : [head.name])));
        const notOwned = (yield* store.libraryNames).filter((name) => !owned.has(name));
        const others = [...handover.computers, ...(previous === null ? [] : [previous])].filter(
          (computer) => computer.environmentId !== store.environmentId,
        );
        yield* store.update((state) => ({
          ...state,
          role: "home",
          notOwned,
          libraryId: handover.libraryId,
          generation: Math.max(handover.generation, state.generation),
          home: null,
          movedTo: null,
          notice: null,
          writing: null,
          items: Object.fromEntries(
            handover.items.map((head) => [
              head.id,
              {
                ...head,
                baseName: head.name,
                deletedAt: head.deleted ? (history.list(head.id)[0]?.revision.at ?? null) : null,
                executables: state.items[head.id]?.executables ?? [],
              },
            ]),
          ),
          conflicts: {},
          computers: Object.fromEntries(
            others.map((computer) => [
              computer.environmentId,
              {
                label: computer.label,
                lastSeenAt: null,
                applied: {},
                problems: [],
                error: null,
                removed: false,
                discard: {},
              },
            ]),
          ),
        }));
        yield* store.changed(true);
      }),
    );

  const turnOff = (notice: string | null) =>
    store.locked(
      Effect.gen(function* () {
        const libraryId = String(yield* store.newItemId);
        yield* store.update((state) => ({
          ...state,
          role: "off",
          notOwned: [],
          libraryId,
          home: null,
          movedTo: null,
          writing: null,
          notice,
          generation: Math.max(
            state.generation,
            ...Object.values(state.items).map((item) => item.revision),
          ),
          items: Object.fromEntries(
            Object.entries(state.items).filter(([, item]) => !item.deleted),
          ),
          conflicts: {},
          computers: {},
          allowReplace: [],
          shareWhenSynced: [],
        }));
        yield* store.changed(true);
      }),
    );

  const readManifest = Effect.fnUntraced(function* (home: NonNullable<SkillStore.State["home"]>) {
    const answer = yield* ask(home.environmentId, { call: "manifest", joining: "joined" });
    if (answer.answer === "manifest") return answer.manifest;
    if (answer.answer === "refused" && answer.reason === "removed") {
      yield* turnOff(answer.message);
      return undefined;
    }
    if (answer.answer !== "moved") return yield* unexpected(answer);
    const { to, handover } = answer;
    if (to.environmentId === store.environmentId) {
      if (handover === null) return yield* unexpected(answer);
      yield* finishTakeover(handover, home);
      return undefined;
    }
    const reachable = yield* client.canReach(to.environmentId);
    yield* store.locked(
      store.update((state) => ({
        ...state,
        ...(reachable ? { home: to, movedTo: null } : { movedTo: to }),
      })),
    );
    yield* store.changed(false);
    return yield* reachable
      ? new SkillLibraryError({
          reason: "offline",
          message: `The library moved to ${to.label}. Connecting there.`,
        })
      : syncError(`The library moved to ${to.label}. Link this computer to it to keep syncing.`);
  });

  const passOnce = Effect.gen(function* () {
    let problems: ReadonlyArray<SkillSyncProblem> = [];
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const { role, home } = store.state();
      if (role !== "computer" || home === null) return;
      const manifest = yield* readManifest(home);
      if (manifest === undefined) return;
      const steps = yield* store.locked(
        Effect.gen(function* () {
          yield* store.composeInstructions;
          const observed = yield* store.observe;
          if (observed.missing.length > 0) {
            return yield* syncError(
              `${observed.missing.length} skills disappeared from ${store.libraryFolder} at once. Put them back, or confirm that you deleted them.`,
            );
          }
          yield* settleWriting(observed);
          const state = store.state();
          return planSync({
            items: Object.values(state.items),
            localHashes: new Map([...observed.locals].map(([id, local]) => [id, local.tree.hash])),
            settling: observed.settling,
            manifest,
            writing: state.writing?.itemId ?? null,
            blocked: yield* blockedReasons(manifest),
          });
        }),
      );
      const work = steps.filter((step) => step.kind !== "problem");
      const found: Array<SkillSyncProblem> = [];
      for (const step of steps) {
        const target =
          step.kind === "problem"
            ? { id: step.problem.itemId, name: step.problem.name }
            : "head" in step
              ? step.head
              : step.item;
        const problem = yield* runStep(home.environmentId, step).pipe(
          Effect.catchIf(
            (error) => !["sync", "offline", "notLinked"].includes(error.reason),
            (error) => Effect.succeed(problemOf(target, "failed", error.message)),
          ),
        );
        if (problem !== undefined) found.push(problem);
      }
      yield* store.locked(store.composeInstructions);
      problems = found;
      if (work.length === 0 || found.length >= steps.length) break;
    }
    const { home, role, shareWhenSynced } = store.state();
    if (role !== "computer" || home === null) return;
    if (shareWhenSynced.length > 0) {
      yield* store.locked(
        Effect.gen(function* () {
          for (const driver of shareWhenSynced) {
            yield* store.shareInstructions(ProviderDriverKind.make(driver)).pipe(Effect.ignore);
          }
          yield* store.update((state) => ({ ...state, shareWhenSynced: [] }));
        }),
      );
    }
    const syncedAt = yield* store.now;
    yield* store.locked(store.update((state) => ({ ...state, lastSyncedAt: syncedAt })));
    yield* ask(home.environmentId, {
      call: "report",
      problems,
      applied: Object.fromEntries(
        Object.values(store.state().items).flatMap((item) =>
          item.deleted || item.revision === 0 ? [] : [[item.id, item.revision]],
        ),
      ),
      error: null,
    });
    yield* setStatus({ connection: "online", error: null, problems });
    yield* store.changed(false);
  });

  const pass = passing.withPermits(1)(passOnce).pipe(Effect.withSpan("SkillSync.pass"));

  const failedPass = Effect.fnUntraced(function* (error: SkillLibraryError) {
    const { home, role } = store.state();
    if (role === "computer" && home !== null && error.reason !== "offline") {
      yield* ask(home.environmentId, {
        call: "report",
        problems: [],
        applied: {},
        error: error.message,
      }).pipe(Effect.ignore);
    }
    yield* setStatus({
      connection: error.reason === "offline" ? "offline" : "failed",
      error: error.message,
    });
  });

  const follow = Effect.fnUntraced(function* (home: EnvironmentId) {
    const remote = yield* client.changes(home, store.environmentId);
    const local = SubscriptionRef.changes(store.homeChanges).pipe(Stream.map(() => undefined));
    const recheck = Stream.tick(RECHECK_INTERVAL).pipe(Stream.map(() => undefined));
    yield* remote.pipe(
      Stream.merge(local),
      Stream.merge(recheck),
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.takeWhile(() => store.state().home?.environmentId === home),
      Stream.runForEach(() => pass),
    );
  });

  const loop = Effect.gen(function* () {
    let failures = 0;
    while (true) {
      const { role, home } = store.state();
      if (role !== "computer" || home === null) {
        yield* SubscriptionRef.changes(store.homeChanges).pipe(
          Stream.filter(() => store.state().role === "computer"),
          Stream.runHead,
        );
        failures = 0;
        continue;
      }
      yield* setStatus({ connection: "connecting" });
      const connectedAt = yield* store.now;
      const outcome = yield* Effect.scoped(follow(home.environmentId)).pipe(Effect.result);
      if (outcome._tag === "Success") {
        failures = 0;
        continue;
      }
      yield* failedPass(outcome.failure);
      const lastedMs = Date.parse(yield* store.now) - Date.parse(connectedAt);
      failures = lastedMs > 60_000 ? 1 : failures + 1;
      yield* Effect.sleep(Duration.seconds(Math.min(2 ** (failures - 1), MAX_RETRY_SECONDS))).pipe(
        Effect.raceFirst(
          SubscriptionRef.changes(store.homeChanges).pipe(Stream.drop(1), Stream.runHead),
        ),
      );
    }
  });

  let lastSignature = "";
  const watchFiles = Effect.gen(function* () {
    const watched = (yield* Ref.get(watchers)) > 0;
    if (store.state().role === "off" && !watched) return;
    const signature = yield* library.poll;
    if (signature === lastSignature) return;
    lastSignature = signature;
    if (store.state().role === "computer") yield* store.changed(true);
  }).pipe(
    Effect.ignoreCause({ log: true }),
    Effect.andThen(Effect.sleep(POLL_INTERVAL)),
    Effect.forever,
  );

  yield* Effect.forkScoped(loop.pipe(Effect.ignoreCause({ log: true })));
  yield* Effect.forkScoped(watchFiles);

  const current = Ref.get(status).pipe(
    Effect.flatMap(({ connection, error, problems }) => library.state(connection, error, problems)),
  );

  const subscribe: SkillSync["Service"]["subscribe"] = Stream.unwrap(
    Effect.acquireRelease(
      Ref.update(watchers, (count) => count + 1),
      () => Ref.update(watchers, (count) => count - 1),
    ).pipe(
      Effect.as(
        SubscriptionRef.changes(store.changes).pipe(
          Stream.merge(Stream.tick(UI_RECHECK_INTERVAL)),
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.mapEffect(() => current),
          Stream.changesWith((left, right) => Equal.equals(left, right)),
        ),
      ),
    ),
  );

  const previewJoin: SkillSync["Service"]["previewJoin"] = Effect.fn("SkillSync.previewJoin")(
    function* (input) {
      const answer = yield* ask(input.homeEnvironmentId, {
        call: "manifest",
        joining: "preview",
      });
      if (answer.answer !== "manifest") return yield* unexpected(answer);
      const { manifest } = answer;
      return yield* store.locked(
        Effect.gen(function* () {
          yield* store.observe;
          const items: Array<SkillsJoinPreviewItem> = [];
          for (const head of manifest.items) {
            if (head.deleted) continue;
            if (head.kind === "instructions") {
              const local = yield* store.readLocal({ ...head, executables: [] });
              const differs = Option.isSome(local) && local.value.tree.hash !== head.hash;
              items.push({
                itemId: head.id,
                name: head.name,
                scripts: false,
                action: Option.isNone(local) ? "add" : differs ? "replace" : "same",
                copies: differs ? [store.locationOf(head)] : [],
              });
              continue;
            }
            const occupants = yield* occupantsToMove(head);
            const there = yield* store.occupants(head.name, true);
            items.push({
              itemId: head.id,
              name: head.name,
              scripts: head.scripts,
              action: occupants.length > 0 ? "replace" : there.length > 0 ? "same" : "add",
              copies: occupants.map((occupant) => occupant.path),
            });
          }
          const names = new Set(
            manifest.items.flatMap((head) => (head.deleted ? [] : [head.name])),
          );
          return {
            home: manifest.label,
            items: items.toSorted((left, right) => left.name.localeCompare(right.name)),
            onlyHere: Object.values(store.state().items)
              .filter((item) => item.kind === "skill" && !item.deleted && !names.has(item.name))
              .map((item) => item.name)
              .toSorted(),
            instructions: yield* store.instructionTargets,
          };
        }),
      );
    },
  );

  const join = Effect.fn("SkillSync.join")(function* (
    input: Extract<SkillsChangeInput, { readonly kind: "join" }>,
  ) {
    const state = store.state();
    if (state.role === "computer") {
      return yield* syncError("This computer already syncs. Leave that library first.");
    }
    if (
      state.role === "home" &&
      Object.values(state.computers).some((computer) => !computer.removed)
    ) {
      return yield* syncError(
        "Other computers sync from this one. Move the home computer or remove them first.",
      );
    }
    const answer = yield* ask(input.homeEnvironmentId, { call: "manifest", joining: "join" });
    if (answer.answer !== "manifest") return yield* unexpected(answer);
    const { manifest } = answer;
    yield* store.locked(
      store.update((current) => ({
        ...current,
        role: "computer",
        libraryId: manifest.libraryId,
        home: { environmentId: input.homeEnvironmentId, label: manifest.label },
        movedTo: null,
        notice: null,
        writing: null,
        items: {},
        computers: {},
        conflicts: {},
        generation: 0,
        lastSyncedAt: null,
        allowReplace: [...input.replace],
        shareWhenSynced: [...input.shareInstructions],
      })),
    );
    yield* Ref.set(status, { connection: "connecting", error: null, problems: [] });
    yield* store.changed(true);
  });

  const leave = Effect.fn("SkillSync.leave")(function* () {
    const { role, home } = store.state();
    if (role === "home") {
      const joined = Object.values(store.state().computers).some((computer) => !computer.removed);
      if (joined) {
        return yield* syncError(
          "Other computers sync from this one. Move the home computer or remove them first.",
        );
      }
      return yield* turnOff(null);
    }
    if (role !== "computer" || home === null) return;
    yield* passing.withPermits(1)(
      ask(home.environmentId, { call: "leave" }).pipe(Effect.ignore, Effect.andThen(turnOff(null))),
    );
  });

  const takeOver = Effect.fn("SkillSync.takeOver")(function* () {
    const { role, home } = store.state();
    if (role !== "computer" || home === null) {
      return yield* syncError("This computer must sync with the library first.");
    }
    yield* passing.withPermits(1)(
      Effect.gen(function* () {
        yield* passOnce;
        const { problems } = yield* Ref.get(status);
        if (problems.length > 0) {
          return yield* syncError(
            "This computer is not up to date yet. Settle what's left, then try again.",
          );
        }
        const listed = yield* ask(home.environmentId, { call: "revisions" });
        if (listed.answer !== "revisions") return yield* unexpected(listed);
        for (const revisionId of listed.ids) {
          if (history.get(revisionId) !== undefined) continue;
          const answer = yield* ask(home.environmentId, { call: "revision", revisionId });
          if (answer.answer !== "revision") continue;
          yield* store.locked(history.importBundle(answer.revision));
        }
        const manifest = yield* readManifest(home);
        if (manifest === undefined) return;
        const items = store.state().items;
        const behind = manifest.items.some(
          (head) => !head.deleted && items[head.id]?.revision !== head.revision,
        );
        if (behind) {
          return yield* syncError("The library changed while it was being moved. Try again.");
        }
        const answer = yield* ask(home.environmentId, {
          call: "handover",
          generation: manifest.generation,
        });
        if (answer.answer !== "handover") return yield* unexpected(answer);
        yield* finishTakeover(answer.handover, home);
      }),
    );
  });

  const syncNow = Effect.suspend(() =>
    store.state().role === "computer" ? store.changed(true) : Effect.void,
  );

  const change: SkillSync["Service"]["change"] = Effect.fn("SkillSync.change")(function* (input) {
    switch (input.kind) {
      case "join":
        yield* join(input);
        return {};
      case "leave":
        yield* leave();
        return {};
      case "takeOverHome":
        yield* takeOver();
        return {};
      case "syncNow":
        yield* syncNow;
        return {};
      default:
        return yield* library.change(input);
    }
  });

  return SkillSync.of({ subscribe, change, previewJoin, syncNow });
});

export const layer = Layer.effect(SkillSync, make);
