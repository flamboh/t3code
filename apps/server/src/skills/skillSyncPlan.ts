import type { SkillItemHead, SkillSyncManifest, SkillSyncProblem } from "@t3tools/contracts";

import type { Item } from "./SkillStore.ts";

export type SyncStep =
  | { readonly kind: "adopt"; readonly head: SkillItemHead }
  | { readonly kind: "pull"; readonly head: SkillItemHead; readonly localHash: string | null }
  | { readonly kind: "remove"; readonly head: SkillItemHead; readonly localHash: string | null }
  | { readonly kind: "push"; readonly item: Item; readonly baseRevision: number }
  | { readonly kind: "disown"; readonly item: Item }
  | { readonly kind: "problem"; readonly problem: SkillSyncProblem };

export function planSync(input: {
  readonly items: ReadonlyArray<Item>;
  readonly localHashes: ReadonlyMap<string, string>;
  readonly settling: ReadonlySet<string>;
  readonly manifest: SkillSyncManifest;
  readonly writing: string | null;
  readonly blocked: ReadonlyMap<string, string>;
}): ReadonlyArray<SyncStep> {
  const steps: Array<SyncStep> = [];
  const known = new Map<string, Item>(input.items.map((item) => [item.id, item]));
  const heads = new Map<string, SkillItemHead>(input.manifest.items.map((head) => [head.id, head]));
  const problem = (
    item: Pick<SkillItemHead, "id" | "name">,
    state: SkillSyncProblem["state"],
    reason?: string,
  ) =>
    steps.push({
      kind: "problem",
      problem: {
        itemId: item.id,
        name: item.name,
        state,
        ...(reason === undefined ? {} : { reason }),
      },
    });

  for (const head of input.manifest.items) {
    if (known.has(head.id) || head.deleted) continue;
    const reason = input.blocked.get(head.id);
    if (reason === undefined) steps.push({ kind: "pull", head, localHash: null });
    else problem(head, "blocked", reason);
  }

  for (const item of input.items) {
    const head = heads.get(item.id);
    if (input.settling.has(item.id)) {
      problem(item, "waiting");
      continue;
    }
    const localHash = item.deleted ? null : (input.localHashes.get(item.id) ?? null);
    if (head === undefined) {
      if (item.revision !== 0) steps.push({ kind: "disown", item });
      else if (localHash !== null) steps.push({ kind: "push", item, baseRevision: 0 });
      else steps.push({ kind: "disown", item });
      continue;
    }
    const reason = input.blocked.get(item.id);
    if (reason !== undefined) {
      problem(head, "blocked", reason);
      continue;
    }
    const incoming = (): SyncStep =>
      head.deleted ? { kind: "remove", head, localHash } : { kind: "pull", head, localHash };
    if (input.writing === item.id) {
      steps.push(incoming());
      continue;
    }
    const localChanged =
      item.revision === 0 || localHash !== item.hash || item.name !== item.baseName;
    const homeChanged = head.revision !== item.revision;
    if (!localChanged && !homeChanged) continue;
    if (!localChanged) {
      steps.push(incoming());
      continue;
    }
    if (!homeChanged) {
      steps.push({ kind: "push", item, baseRevision: item.revision });
      continue;
    }
    if (head.deleted && localHash === null) {
      steps.push({ kind: "remove", head, localHash });
      continue;
    }
    if (!head.deleted && localHash === null) {
      steps.push(incoming());
      continue;
    }
    if (!head.deleted && localHash === head.hash) {
      steps.push(
        item.name === head.name ? { kind: "adopt", head } : { kind: "pull", head, localHash },
      );
      continue;
    }
    if (localHash === item.hash || input.manifest.discard[item.id] === localHash) {
      steps.push(incoming());
      continue;
    }
    if (input.manifest.conflicts[item.id] === localHash) {
      problem(item, "conflict");
      continue;
    }
    steps.push({ kind: "push", item, baseRevision: item.revision });
  }
  return steps;
}
