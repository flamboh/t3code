import type { sampleActions, SampleComputer, SampleLibrary, SampleSkill } from "./sampleLibrary";

export type InstructionPart = Parameters<typeof sampleActions.setInstructions>[0];

export type LibraryItem =
  | { readonly kind: "skill"; readonly id: string }
  | { readonly kind: "instructions"; readonly part: InstructionPart };

export type LibrarySort = "edited" | "used" | "longest";
export type EditorMode = "edit" | "preview";
export type Drafts = Readonly<Record<string, string>>;

export interface ReachRow {
  readonly computer: SampleComputer;
  readonly text: string;
  readonly tone: "good" | "quiet" | "warning";
}

export interface Reach {
  readonly summary: string;
  readonly tone: ReachRow["tone"];
  readonly rows: ReadonlyArray<ReachRow>;
}

export const SKILL_FILE = "SKILL.md";

export const fileKey = (skillId: string, path: string) => `skill:${skillId}:${path}`;

export function partKey(part: InstructionPart) {
  if (part.kind === "shared") return "instructions:shared";
  return part.kind === "computer"
    ? `instructions:computer:${part.id}`
    : `instructions:provider:${part.name}`;
}

export const itemKey = (item: LibraryItem) =>
  item.kind === "skill" ? `skill:${item.id}` : partKey(item.part);

export function partLabel(library: SampleLibrary, part: InstructionPart) {
  if (part.kind === "shared") return "Shared for all";
  if (part.kind === "provider") return part.name;
  return library.computers.find((computer) => computer.id === part.id)?.name ?? part.id;
}

export function partText(library: SampleLibrary, part: InstructionPart) {
  if (part.kind === "shared") return library.instructions.shared;
  return part.kind === "computer"
    ? (library.instructions.byComputer[part.id] ?? "")
    : (library.instructions.byProvider[part.name] ?? "");
}

export function additionParts(library: SampleLibrary): ReadonlyArray<InstructionPart> {
  const providers = new Set(library.computers.flatMap((computer) => computer.providers));
  return [
    ...library.computers.map((computer) => ({ kind: "computer", id: computer.id }) as const),
    ...Array.from(providers, (name) => ({ kind: "provider", name }) as const),
  ];
}

export function splitSkillFile(contents: string) {
  const head = /^---\n[\s\S]*?\n---\n*/.exec(contents)?.[0] ?? "";
  return {
    head,
    body: contents.slice(head.length),
    description: /^description: ?(.*)$/m.exec(head)?.[1] ?? null,
  };
}

export function withDescription(contents: string, description: string) {
  const { head, body } = splitSkillFile(contents);
  const line = description.replace(/\s*\n\s*/g, " ");
  return head.replace(/^description:.*$/m, () => `description: ${line}`) + body;
}

export const skillContents = (skill: SampleSkill) =>
  skill.files.find((file) => file.path === SKILL_FILE)?.contents ?? "";

export function skillIsDirty(skill: SampleSkill, drafts: Drafts) {
  return skill.files.some((file) => {
    const draft = drafts[fileKey(skill.id, file.path)];
    return draft !== undefined && draft !== file.contents;
  });
}

const stateFor = (skill: SampleSkill, computer: SampleComputer) =>
  skill.conflict?.computerId === computer.id
    ? "conflict"
    : (skill.sync[computer.id] ?? "notInstalled");

export function waitingFor(skill: SampleSkill, computers: SampleLibrary["computers"]) {
  return computers
    .filter((computer) => stateFor(skill, computer) === "waiting")
    .map((computer) => computer.name);
}

const names = (computers: ReadonlyArray<SampleComputer>) =>
  new Intl.ListFormat("en").format(computers.map((computer) => computer.name));

export function skillReach(skill: SampleSkill, computers: SampleLibrary["computers"]): Reach {
  const inState = (state: ReturnType<typeof stateFor>) =>
    computers.filter((computer) => stateFor(skill, computer) === state);
  const current = inState("current").length;
  const conflict = inState("conflict");
  const waiting = inState("waiting");
  const updating = inState("updating");
  const missing = inState("notInstalled");
  const off = inState("needsApproval");
  const detail =
    conflict.length > 0
      ? `${names(conflict)} has a different version.`
      : waiting.length > 0
        ? `${names(waiting)} ${waiting.length === 1 ? "gets it when it wakes" : "get it when they wake"}.`
        : updating.length > 0
          ? `${names(updating)} ${updating.length === 1 ? "is" : "are"} getting it now.`
          : missing.length > 0
            ? `It is not on ${names(missing)}.`
            : off.length > 0
              ? `Sync is off on ${names(off)}.`
              : "";
  const summary =
    current === computers.length
      ? `Up to date on all ${computers.length} computers.`
      : `Up to date on ${current} of ${computers.length} computers. ${detail}`;
  return {
    summary,
    tone: conflict.length > 0 ? "warning" : current === computers.length ? "good" : "quiet",
    rows: computers.map((computer): ReachRow => {
      const state = stateFor(skill, computer);
      if (state === "current") return { computer, text: "Up to date", tone: "good" };
      if (state === "conflict") return { computer, text: "Different version", tone: "warning" };
      if (state === "waiting")
        return { computer, text: `Asleep, last seen ${computer.lastSeen}`, tone: "quiet" };
      if (state === "updating") return { computer, text: "Getting it now", tone: "quiet" };
      if (state === "needsApproval") return { computer, text: "Sync is off", tone: "quiet" };
      return { computer, text: "Not on this computer", tone: "quiet" };
    }),
  };
}

export function instructionReach(library: SampleLibrary, part: InstructionPart): Reach {
  const readers = library.computers.filter(
    (computer) =>
      part.kind === "shared" ||
      (part.kind === "computer" ? computer.id === part.id : computer.providers.includes(part.name)),
  );
  const off = readers.filter((computer) => !computer.syncEnabled);
  const asleep = readers.filter((computer) => computer.syncEnabled && !computer.online);
  const reached = readers.length - off.length;
  const lead =
    part.kind === "computer"
      ? `Only ${names(readers)} reads this.`
      : `Goes to ${reached} of ${readers.length} computers${part.kind === "provider" ? ` with ${part.name}` : ""}.`;
  const detail =
    asleep.length > 0
      ? ` ${names(asleep)} gets changes when it wakes.`
      : off.length > 0
        ? ` Sync is off on ${names(off)}.`
        : "";
  return {
    summary: lead + detail,
    tone: off.length + asleep.length === 0 ? "good" : "quiet",
    rows: readers.map((computer) => ({
      computer,
      text: !computer.syncEnabled
        ? "Sync is off"
        : computer.online
          ? "Online"
          : `Asleep, last seen ${computer.lastSeen}`,
      tone: computer.syncEnabled && computer.online ? "good" : "quiet",
    })),
  };
}

const UNIT_MINUTES: Readonly<Record<string, number>> = {
  minute: 1,
  hour: 60,
  day: 1440,
  week: 10080,
  month: 43200,
};

function ageInMinutes(when: string) {
  if (when === "yesterday") return 1440;
  const match = /^(\d+) (\w+?)s? ago$/.exec(when);
  return match ? Number(match[1]) * (UNIT_MINUTES[match[2] ?? ""] ?? 0) : 0;
}

export function visibleSkills(
  skills: ReadonlyArray<SampleSkill>,
  query: string,
  sort: LibrarySort,
  unusedOnly: boolean,
) {
  const needle = query.trim().toLowerCase();
  const nameMisses = (skill: SampleSkill) => (skill.name.toLowerCase().includes(needle) ? 0 : 1);
  return skills
    .filter(
      (skill) =>
        (!unusedOnly || skill.usesLast30Days === 0) &&
        (needle === "" ||
          nameMisses(skill) === 0 ||
          skill.files.some((file) => file.contents.toLowerCase().includes(needle))),
    )
    .toSorted(
      (a, b) =>
        nameMisses(a) - nameMisses(b) ||
        (sort === "used"
          ? b.usesLast30Days - a.usesLast30Days
          : sort === "longest"
            ? b.words - a.words
            : ageInMinutes(a.edited) - ageInMinutes(b.edited)),
    );
}

export interface ComparedLine {
  readonly number: number;
  readonly text: string;
  readonly changed: boolean;
}

export function compareLines(mine: string, theirs: string) {
  const left = mine.trimEnd().split("\n");
  const right = theirs.trimEnd().split("\n");
  const lengths = Array.from({ length: left.length + 1 }, () =>
    Array.from({ length: right.length + 1 }, () => 0),
  );
  const at = (row: number, column: number) => lengths[row]?.[column] ?? 0;
  for (let row = left.length - 1; row >= 0; row -= 1) {
    for (let column = right.length - 1; column >= 0; column -= 1) {
      lengths[row]![column] =
        left[row] === right[column]
          ? at(row + 1, column + 1) + 1
          : Math.max(at(row + 1, column), at(row, column + 1));
    }
  }
  const mineSame = new Set<number>();
  const theirsSame = new Set<number>();
  let row = 0;
  let column = 0;
  while (row < left.length && column < right.length) {
    if (left[row] === right[column]) {
      mineSame.add(row);
      theirsSame.add(column);
      row += 1;
      column += 1;
    } else if (at(row + 1, column) >= at(row, column + 1)) row += 1;
    else column += 1;
  }
  const mark = (lines: ReadonlyArray<string>, same: ReadonlySet<number>) =>
    lines.map((text, index): ComparedLine => ({
      number: index + 1,
      text,
      changed: !same.has(index),
    }));
  return { mine: mark(left, mineSame), theirs: mark(right, theirsSame) };
}
