import {
  sampleActions,
  type SampleComputer,
  type SampleInstructions,
  type SampleLibrary,
  type SampleSkill,
} from "./sampleLibrary";

export type InstructionsPart = Parameters<typeof sampleActions.setInstructions>[0];

export type ChangesView =
  | { readonly kind: "skill"; readonly id: string }
  | { readonly kind: "instructions"; readonly part: InstructionsPart };

export interface ChangesDraft {
  readonly key: string;
  readonly view: ChangesView;
  readonly path: string;
  readonly contents: string;
}

export type UndoStep =
  | { readonly kind: "restore"; readonly id: string }
  | { readonly kind: "remove"; readonly ids: ReadonlyArray<string> }
  | {
      readonly kind: "file";
      readonly id: string;
      readonly path: string;
      readonly before: string;
      readonly after: string;
    }
  | {
      readonly kind: "instructions";
      readonly part: InstructionsPart;
      readonly before: string;
      readonly after: string;
    };

export interface ChangesActions {
  readonly open: (view: ChangesView) => void;
  readonly goHome: () => void;
  readonly focusField: () => void;
  readonly ask: (request: string) => void;
  readonly create: (name: string) => void;
  readonly install: (names: ReadonlyArray<string>) => void;
  readonly settle: (skill: SampleSkill, choice: "mine" | "theirs" | "both") => void;
  readonly turnOn: (computer: SampleComputer) => void;
  readonly update: (skill: SampleSkill) => void;
  readonly remove: (ids: ReadonlyArray<string>) => void;
  readonly restore: (id: string) => void;
  readonly undo: (step: UndoStep | undefined) => void;
  readonly setDraft: (draft: ChangesDraft) => void;
  readonly discardDraft: (key: string) => void;
  readonly saveDraft: (draft: ChangesDraft) => void;
}

export const INSTRUCTIONS_FILE = "AGENTS.md";
export const MAIN_FILE = "SKILL.md";
export const LONG_SKILL_WORDS = 2000;

export const viewKey = (view: ChangesView): string => {
  if (view.kind === "skill") return `skill:${view.id}`;
  const { part } = view;
  if (part.kind === "shared") return "instructions:shared";
  return part.kind === "computer"
    ? `instructions:computer:${part.id}`
    : `instructions:provider:${part.name}`;
};

export const draftKey = (view: ChangesView, path: string) => `${viewKey(view)}:${path}`;

export const computerName = (library: SampleLibrary, id: string) =>
  library.computers.find((computer) => computer.id === id)?.name ?? id;

export const partName = (library: SampleLibrary, part: InstructionsPart) =>
  part.kind === "shared"
    ? "every computer"
    : part.kind === "computer"
      ? computerName(library, part.id)
      : part.name;

export const viewName = (library: SampleLibrary, view: ChangesView) =>
  view.kind === "skill" ? view.id : `instructions for ${partName(library, view.part)}`;

export const partContents = (instructions: SampleInstructions, part: InstructionsPart) =>
  part.kind === "shared"
    ? instructions.shared
    : part.kind === "computer"
      ? (instructions.byComputer[part.id] ?? "")
      : (instructions.byProvider[part.name] ?? "");

export const instructionParts = (library: SampleLibrary): ReadonlyArray<InstructionsPart> => [
  { kind: "shared" },
  ...library.computers.map((computer) => ({ kind: "computer" as const, id: computer.id })),
  ...Object.keys(library.instructions.byProvider).map((name) => ({
    kind: "provider" as const,
    name,
  })),
];

export const savedContents = (library: SampleLibrary, view: ChangesView, path: string) =>
  view.kind === "instructions"
    ? partContents(library.instructions, view.part)
    : library.skills.find((skill) => skill.id === view.id)?.files.find((file) => file.path === path)
        ?.contents;

export const hasScripts = (skill: SampleSkill) => skill.files.some((file) => file.script);

export const joinNames = (names: ReadonlyArray<string>) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

export const countOf = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

export function deliverySentence(library: SampleLibrary, skill: SampleSkill): string {
  if (skill.conflict) {
    return `Waiting for you. ${computerName(library, skill.conflict.computerId)} has a different version.`;
  }
  const synced = library.computers.filter((computer) => computer.syncEnabled);
  const withState = (state: SampleSkill["sync"][string]) =>
    synced.filter((computer) => skill.sync[computer.id] === state);
  const names = (computers: ReadonlyArray<SampleComputer>) =>
    joinNames(computers.map((computer) => computer.name));
  const updating = withState("updating");
  const missing = withState("notInstalled");
  const offline = withState("waiting").filter((computer) => !computer.online);
  const queued = withState("waiting").filter((computer) => computer.online);
  const sentences = [
    updating.length > 0 ? `${names(updating)} is updating now.` : null,
    queued.length > 0 ? `${names(queued)} is next.` : null,
    offline.length > 0 ? `${names(offline)} ${offline.length === 1 ? "is" : "are"} offline.` : null,
    missing.length > 0 ? `Not on ${names(missing)}.` : null,
  ].filter((sentence) => sentence !== null);
  if (sentences.length === 0) return "On every synced computer.";
  if (updating.length === 0 && queued.length === 0 && missing.length === 0) {
    return `On every synced computer that is awake. ${sentences.join(" ")}`;
  }
  return sentences.join(" ");
}

export function computerSentence(computer: SampleComputer, skill: SampleSkill): string {
  if (!computer.syncEnabled) return "Sync is off";
  if (skill.conflict?.computerId === computer.id) return "Has a different version";
  const state = skill.sync[computer.id];
  if (state === "waiting") {
    return computer.online ? "Is next" : `Gets it when it wakes. Last seen ${computer.lastSeen}`;
  }
  if (state === "updating") return "Updating now";
  if (state === "notInstalled") return "Does not have this skill";
  return "Has this version";
}

export const instructionsReach = (computer: SampleComputer) =>
  !computer.syncEnabled
    ? "Sync is off, so it does not get this"
    : computer.online
      ? "Gets changes right away"
      : `Gets changes when it wakes. Last seen ${computer.lastSeen}`;

export const cleanupReason = (skill: SampleSkill) =>
  [
    skill.usesTotal === 0
      ? "Never used"
      : skill.usesLast30Days === 0
        ? `Last used ${skill.lastUsed}`
        : null,
    skill.words > LONG_SKILL_WORDS
      ? `very long, ${skill.words.toLocaleString("en-US")} words`
      : null,
  ]
    .filter((reason) => reason !== null)
    .join(", ");

export const needsCleanup = (skill: SampleSkill) =>
  skill.history[0]?.when !== "just now" &&
  (skill.usesLast30Days === 0 || skill.words > LONG_SKILL_WORDS);

export function canUndo(library: SampleLibrary, step: UndoStep): boolean {
  if (step.kind === "restore") {
    return (
      library.deleted.some((skill) => skill.id === step.id) &&
      !library.skills.some((skill) => skill.id === step.id)
    );
  }
  if (step.kind === "remove") {
    return step.ids.every((id) => library.skills.some((skill) => skill.id === id));
  }
  if (step.kind === "file") {
    return savedContents(library, { kind: "skill", id: step.id }, step.path) === step.after;
  }
  return partContents(library.instructions, step.part) === step.after;
}

export function applyUndo(step: UndoStep) {
  if (step.kind === "restore") sampleActions.restoreSkill(step.id);
  else if (step.kind === "remove") for (const id of step.ids) sampleActions.deleteSkill(id);
  else if (step.kind === "file") sampleActions.saveFile(step.id, step.path, step.before);
  else sampleActions.setInstructions(step.part, step.before);
}

export function parseRepo(query: string): string | null {
  const match =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(
      query,
    ) ?? /^([\w.-]+)\/([\w.-]+)$/.exec(query);
  return match ? `${match[1]}/${match[2]}` : null;
}

export interface VersionHunk {
  readonly context: string | null;
  readonly left: ReadonlyArray<string>;
  readonly right: ReadonlyArray<string>;
}

export function versionHunks(left: string, right: string): ReadonlyArray<VersionHunk> {
  const a = left.trimEnd().split("\n");
  const b = right.trimEnd().split("\n");
  const lengths = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0),
  );
  const at = (i: number, j: number) => lengths[i]?.[j] ?? 0;
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const row = lengths[i];
      if (row) row[j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const hunks: Array<VersionHunk> = [];
  let context: string | null = null;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      if (a[i]?.trim()) context = a[i] ?? null;
      i += 1;
      j += 1;
      continue;
    }
    const onlyLeft: Array<string> = [];
    const onlyRight: Array<string> = [];
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) {
      if (j >= b.length || (i < a.length && at(i + 1, j) >= at(i, j + 1))) {
        onlyLeft.push(a[i] ?? "");
        i += 1;
      } else {
        onlyRight.push(b[j] ?? "");
        j += 1;
      }
    }
    hunks.push({ context, left: onlyLeft, right: onlyRight });
    context = null;
  }
  return hunks;
}

export function splitChange(line: string, other: string | undefined) {
  if (other === undefined) return { before: "", changed: line, after: "" };
  const words = line.split(/(\s+)/);
  const others = other.split(/(\s+)/);
  let start = 0;
  while (start < words.length && start < others.length && words[start] === others[start])
    start += 1;
  let end = 0;
  while (
    end < words.length - start &&
    end < others.length - start &&
    words[words.length - 1 - end] === others[others.length - 1 - end]
  ) {
    end += 1;
  }
  return {
    before: words.slice(0, start).join(""),
    changed: words.slice(start, words.length - end).join(""),
    after: words.slice(words.length - end).join(""),
  };
}
