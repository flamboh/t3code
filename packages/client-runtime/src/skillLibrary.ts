import {
  type EnvironmentId,
  type InstructionsPart,
  type InstructionsTarget,
  type InstructionsText,
  type LibrarySkill,
  MAX_SKILL_NAME_LENGTH,
  PROVIDER_DISPLAY_NAMES,
  type ProviderDriverKind,
  SKILL_NAME_PATTERN,
  SkillLibraryError,
  type SkillInstallOutcome,
  type SkillPreviewItem,
  type SkillRevision,
  type SkillsJoinPreviewResult,
  type SkillsState,
  type SkillsUsageResult,
  type SkillSyncConflict,
  type SkillSyncProblem,
  type SkillSyncState,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { type M, msg, type Msg, part, plural } from "gt-i18n";

import { errorDisplayMessage } from "./errors/translatable.ts";
import { formatConjunctionList } from "./listFormat.ts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "./state/runtime.ts";

export const SKILL_FILE = "SKILL.md";
const LONG_SKILL_WORDS = 3_000;
const MAX_COMPARED_CELLS = 4_000_000;

export interface SkillEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
  readonly supported: boolean;
  readonly state: SkillsState | null;
  readonly error: string | null;
}

export interface SkillLibraryChoice {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly role: SkillSyncState["role"];
}

export interface SkillLibraries {
  readonly choices: ReadonlyArray<SkillLibraryChoice>;
  readonly loading: boolean;
}

export function skillLibraries(
  environments: ReadonlyArray<SkillEnvironment>,
  primaryId: EnvironmentId | null,
): SkillLibraries {
  const usable = environments
    .filter((environment) => environment.connected && environment.supported)
    .sort(
      (left, right) =>
        Number(right.environmentId === primaryId) - Number(left.environmentId === primaryId),
    );
  const loading = usable.some(({ state, error }) => state === null && error === null);
  const homes = new Map<EnvironmentId, SkillLibraryChoice>();
  const members = new Map<EnvironmentId, EnvironmentId>();
  for (const { environmentId, label, state } of usable) {
    if (state?.sync.role === "home") {
      homes.set(environmentId, { environmentId, name: label, role: "home" });
    }
  }
  for (const { environmentId, state } of usable) {
    if (state?.sync.role !== "computer") continue;
    const home = state.sync.movedTo ?? state.sync.home;
    members.set(environmentId, home.environmentId);
    if (homes.has(home.environmentId)) continue;
    homes.set(home.environmentId, { environmentId, name: home.label, role: "computer" });
  }
  const ownLibrary = primaryId === null ? undefined : (members.get(primaryId) ?? primaryId);
  const choices = [...homes].sort(
    ([left], [right]) => Number(right === ownLibrary) - Number(left === ownLibrary),
  );
  if (choices.length > 0) return { choices: choices.map(([, choice]) => choice), loading };
  const alone = usable.find(({ state }) => state !== null);
  return {
    choices:
      alone === undefined || loading
        ? []
        : [{ environmentId: alone.environmentId, name: alone.label, role: "off" }],
    loading,
  };
}

export type SkillCommandOutcome<A> =
  | { readonly ok: true; readonly value: A }
  | {
      readonly ok: false;
      readonly reason: string | null;
      readonly message: string;
    };

const isSkillLibraryError = Schema.is(SkillLibraryError);

export const skillErrorReason = (error: unknown): SkillLibraryError["reason"] | null =>
  isSkillLibraryError(error) ? error.reason : null;

export function skillCommandOutcome<A>(
  result: AtomCommandResult<A, unknown>,
  resolve: M,
): SkillCommandOutcome<A> {
  if (result._tag === "Success") return { ok: true, value: result.value };
  if (isAtomCommandInterrupted(result)) {
    return {
      ok: false,
      reason: "interrupted",
      message: resolve(msg("The connection dropped before this finished. Check it and try again.")),
    };
  }
  const error = squashAtomCommandFailure(result);
  return {
    ok: false,
    reason: skillErrorReason(error),
    message:
      errorDisplayMessage(error, resolve) ?? resolve(msg("Something went wrong. Try again.")),
  };
}

export const skillKey = (skill: Pick<LibrarySkill, "id" | "itemId">): string =>
  skill.itemId ?? skill.id;

export const agentName = (driver: ProviderDriverKind): string =>
  PROVIDER_DISPLAY_NAMES[driver] ?? driver;

export const partKey = (value: InstructionsPart): string =>
  value.kind === "shared"
    ? "instructions:shared"
    : value.kind === "provider"
      ? `instructions:provider:${value.driver}`
      : `instructions:computer:${value.environmentId}`;

export interface NamedComputer {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export function libraryComputers(
  state: SkillsState,
  environments: ReadonlyArray<NamedComputer>,
): ReadonlyArray<NamedComputer> {
  const known = new Map(environments.map((entry) => [entry.environmentId, entry.label]));
  const found = new Map<EnvironmentId, string>([[state.environmentId, state.computer]]);
  const { sync } = state;
  if (sync.role === "home") {
    for (const { environmentId, label } of sync.computers) found.set(environmentId, label);
  }
  if (sync.role === "computer") found.set(sync.home.environmentId, sync.home.label);
  for (const { part: value } of state.instructions.texts) {
    if (value.kind === "computer" && !found.has(value.environmentId)) {
      found.set(value.environmentId, value.environmentId);
    }
  }
  return Array.from(found, ([environmentId, label]) => ({
    environmentId,
    label: known.get(environmentId) ?? label,
  }));
}

export function partLabel(
  value: InstructionsPart,
  computers: ReadonlyArray<NamedComputer>,
  resolve: M,
): string {
  if (value.kind === "shared") {
    return resolve(msg({ context: "instructions that every agent reads" })`Shared`);
  }
  if (value.kind === "provider") return agentName(value.driver);
  return (
    computers.find((computer) => computer.environmentId === value.environmentId)?.label ??
    value.environmentId
  );
}

export function itemLabel(
  item: { readonly itemId: string; readonly name: string },
  computers: ReadonlyArray<NamedComputer>,
  resolve: M,
): string {
  if (!item.itemId.startsWith("instructions:")) return item.name;
  const [, kind, ...rest] = item.itemId.split(":");
  const value = rest.join(":");
  if (kind === "shared") return resolve(msg("Shared instructions"));
  const name =
    kind === "provider"
      ? agentName(value as ProviderDriverKind)
      : (computers.find((computer) => computer.environmentId === value)?.label ?? value);
  return resolve(msg`Instructions for ${{ name }}`);
}

export function instructionParts(
  state: SkillsState,
  computers: ReadonlyArray<NamedComputer>,
): {
  readonly present: ReadonlyArray<InstructionsPart>;
  readonly missing: ReadonlyArray<InstructionsPart>;
} {
  const drivers = new Set<ProviderDriverKind>(
    state.instructions.targets.map((target) => target.driver),
  );
  for (const { part: value } of state.instructions.texts) {
    if (value.kind === "provider") drivers.add(value.driver);
  }
  const additions: ReadonlyArray<InstructionsPart> = [
    ...computers.map(({ environmentId }) => ({ kind: "computer" as const, environmentId })),
    ...Array.from(drivers, (driver) => ({ kind: "provider" as const, driver })),
  ];
  const written = new Set(
    state.instructions.texts.flatMap((text) => (text.hash === null ? [] : [partKey(text.part)])),
  );
  return {
    present: [{ kind: "shared" }, ...additions.filter((entry) => written.has(partKey(entry)))],
    missing: additions.filter((entry) => !written.has(partKey(entry))),
  };
}

export function instructionsText(
  texts: ReadonlyArray<InstructionsText>,
  value: InstructionsPart,
): SavedText {
  const key = partKey(value);
  const text = texts.find((entry) => partKey(entry.part) === key);
  return { contents: text?.contents ?? "", hash: text?.hash ?? null };
}

export function composedInstructions(
  read: (value: InstructionsPart) => string,
  driver: ProviderDriverKind | null,
  environmentId: EnvironmentId,
): string {
  const parts: ReadonlyArray<InstructionsPart> = [
    { kind: "shared" },
    ...(driver === null ? [] : [{ kind: "provider" as const, driver }]),
    { kind: "computer", environmentId },
  ];
  return parts
    .map((value) => read(value).trim())
    .filter((text) => text !== "")
    .join("\n\n");
}

export function targetStatusText(target: InstructionsTarget): string | Msg {
  switch (target.status) {
    case "notShared":
      return target.contents === null
        ? msg("Has no instructions file")
        : msg("Uses its own file, not the shared text");
    case "current":
      return msg("Reads the shared text");
    case "behind":
      return msg("Has an older version of the shared text");
    case "editedElsewhere":
      return msg("Was changed outside the library");
  }
}

export type SkillUses = ReadonlyMap<
  string,
  { readonly uses: number; readonly usesLast30Days: number; readonly lastUsedAt: string }
>;

export function sumSkillUses(results: ReadonlyArray<SkillsUsageResult | null>): SkillUses | null {
  const known = results.filter((result) => result !== null);
  if (known.length === 0) return null;
  const total = new Map<string, { uses: number; usesLast30Days: number; lastUsedAt: string }>();
  for (const { name, uses, usesLast30Days, lastUsedAt } of known.flatMap(({ skills }) => skills)) {
    const key = name.toLowerCase();
    const before = total.get(key);
    total.set(key, {
      uses: (before?.uses ?? 0) + uses,
      usesLast30Days: (before?.usesLast30Days ?? 0) + usesLast30Days,
      lastUsedAt:
        before !== undefined && before.lastUsedAt > lastUsedAt ? before.lastUsedAt : lastUsedAt,
    });
  }
  return total;
}

export const usesOf = (uses: SkillUses | null, name: string) => uses?.get(name.toLowerCase());

export type SkillSort = "name" | "edited" | "used" | "longest";

export function visibleSkills(
  skills: ReadonlyArray<LibrarySkill>,
  input: {
    readonly query: string;
    readonly sort: SkillSort;
    readonly unusedOnly: boolean;
    readonly uses: SkillUses | null;
  },
): ReadonlyArray<LibrarySkill> {
  const needle = input.query.trim().toLowerCase();
  const recent = (skill: LibrarySkill) => usesOf(input.uses, skill.name)?.usesLast30Days ?? 0;
  const nameMisses = (skill: LibrarySkill) => (skill.name.toLowerCase().includes(needle) ? 0 : 1);
  const compare = (left: LibrarySkill, right: LibrarySkill) => {
    if (input.sort === "used") return recent(right) - recent(left);
    if (input.sort === "longest") return right.words - left.words;
    if (input.sort === "edited") return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    return 0;
  };
  return skills
    .filter(
      (skill) =>
        (!input.unusedOnly || (input.uses !== null && recent(skill) === 0)) &&
        (nameMisses(skill) === 0 || skill.description.toLowerCase().includes(needle)),
    )
    .sort(
      (left, right) =>
        nameMisses(left) - nameMisses(right) ||
        compare(left, right) ||
        left.name.localeCompare(right.name),
    );
}

export const unusedSkillCount = (skills: ReadonlyArray<LibrarySkill>, uses: SkillUses | null) =>
  uses === null
    ? 0
    : skills.filter((skill) => (usesOf(uses, skill.name)?.usesLast30Days ?? 0) === 0).length;

export function skillHints(skill: LibrarySkill): ReadonlyArray<string | Msg> {
  return [
    ...(skill.description.trim() === ""
      ? [msg("It has no description, so agents can't tell when to use it.")]
      : []),
    ...(skill.words > LONG_SKILL_WORDS
      ? [msg("It is long. Agents read all of it each time they use it.")]
      : []),
  ];
}

export type SkillProblemState = SkillSyncProblem["state"];
export type SkillMark = SkillProblemState | "sameName";

const MARK_ORDER: ReadonlyArray<SkillMark> = [
  "conflict",
  "failed",
  "blocked",
  "sameName",
  "waiting",
];

export interface ComputerProblem extends SkillSyncProblem {
  readonly environmentId: EnvironmentId;
  readonly computer: string;
  readonly online: boolean;
}

export function syncProblems(state: SkillsState): ReadonlyArray<ComputerProblem> {
  const { sync } = state;
  if (sync.role === "home") {
    return sync.computers.flatMap(({ environmentId, label, online, problems }) =>
      problems.map((problem) => ({ ...problem, environmentId, computer: label, online })),
    );
  }
  if (sync.role === "computer") {
    return sync.problems.map((problem) => ({
      ...problem,
      environmentId: state.environmentId,
      computer: state.computer,
      online: sync.connection === "online",
    }));
  }
  return [];
}

export function itemMark(
  itemId: string | null,
  problems: ReadonlyArray<ComputerProblem>,
  sameName: boolean,
): SkillMark | null {
  const found = new Set<SkillMark>(
    problems.flatMap((problem) => (problem.itemId === itemId ? [problem.state] : [])),
  );
  if (sameName) found.add("sameName");
  return MARK_ORDER.find((mark) => found.has(mark)) ?? null;
}

export function problemText(problem: Pick<ComputerProblem, "state" | "online">): string | Msg {
  switch (problem.state) {
    case "conflict":
      return msg("Has a different version");
    case "blocked":
      return msg("Something is in the way");
    case "failed":
      return msg("Could not sync");
    case "waiting":
      return problem.online ? msg("Getting it now") : msg("Offline. Gets it when it is back.");
  }
}

export type StatusTone = "good" | "quiet" | "warning";

export interface ItemStatus {
  readonly tone: StatusTone;
  readonly text: string;
  readonly rows: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly home: boolean;
    readonly tone: StatusTone;
    readonly text: string;
    readonly reason: string | null;
  }>;
}

export function itemStatus(
  state: SkillsState,
  itemId: string | null,
  locale: string,
  resolve: M,
): ItemStatus {
  const { sync } = state;
  if (sync.role === "off" || itemId === null) {
    return {
      tone: "quiet",
      text: resolve(msg`Only on ${{ computer: state.computer }}.`),
      rows: [],
    };
  }
  const problems = syncProblems(state).filter((problem) => problem.itemId === itemId);
  if (sync.role === "computer") {
    const [problem] = problems;
    const home = sync.home.label;
    const text =
      problem?.state === "conflict"
        ? msg`Changed here and on ${{ home }}. Settle it on ${{ home }}.`
        : problem?.state === "blocked" || problem?.state === "failed"
          ? msg`Not in step with ${{ home }}.`
          : sync.connection !== "online"
            ? msg`Not connected to ${{ home }}. Changes sync later.`
            : problem?.state === "waiting"
              ? msg`Syncing with ${{ home }} now.`
              : msg`Same as on ${{ home }}.`;
    const bad = problem !== undefined && problem.state !== "waiting";
    return {
      tone: bad ? "warning" : sync.connection === "online" ? "good" : "quiet",
      text: resolve(text),
      rows: [],
    };
  }
  const named = (state: SkillProblemState, online?: boolean) =>
    problems
      .filter(
        (problem) => problem.state === state && (online === undefined || problem.online === online),
      )
      .map((problem) => problem.computer);
  const list = (names: ReadonlyArray<string>) => formatConjunctionList(names, locale, resolve);
  const total = sync.computers.length + 1;
  const conflict = named("conflict");
  const stuck = [...named("blocked"), ...named("failed")];
  const offline = named("waiting", false);
  const arriving = named("waiting", true);
  const text =
    total === 1
      ? msg`Only on ${{ computer: state.computer }}. No other computer uses this library yet.`
      : conflict.length > 0
        ? msg`${plural({ count: conflict.length }, { one: part`${{ computers: list(conflict) }} has a different version.`, other: part`${{ computers: list(conflict) }} have different versions.` })}`
        : stuck.length > 0
          ? msg`Not synced to ${{ computers: list(stuck) }}. Open this for the reason.`
          : offline.length > 0
            ? msg`${plural({ count: offline.length }, { one: part`${{ computers: list(offline) }} is offline and gets this later.`, other: part`${{ computers: list(offline) }} are offline and get this later.` })}`
            : arriving.length > 0
              ? msg`Going to ${{ computers: list(arriving) }} now.`
              : msg`Up to date on all ${{ count: total }} computers.`;
  return {
    tone:
      conflict.length + stuck.length > 0
        ? "warning"
        : offline.length + arriving.length > 0 || total === 1
          ? "quiet"
          : "good",
    text: resolve(text),
    rows: [
      {
        environmentId: state.environmentId,
        label: state.computer,
        home: true,
        tone: "good" as const,
        text: resolve(msg("Up to date")),
        reason: null,
      },
      ...sync.computers.map(({ environmentId, label }) => {
        const problem = problems.find((entry) => entry.environmentId === environmentId);
        return {
          environmentId,
          label,
          home: false,
          tone:
            problem === undefined
              ? ("good" as const)
              : problem.state === "waiting"
                ? ("quiet" as const)
                : ("warning" as const),
          text: resolve(problem === undefined ? msg("Up to date") : problemText(problem)),
          reason: problem?.reason ?? null,
        };
      }),
    ],
  };
}

export function computersSummary(state: SkillsState): string | Msg {
  const { sync } = state;
  if (sync.role === "off") return msg("Not synced");
  if (sync.role === "computer") {
    return sync.connection === "online"
      ? msg`Synced with ${{ home: sync.home.label }}`
      : msg`Not connected to ${{ home: sync.home.label }}`;
  }
  const count = sync.computers.length + 1;
  const attention = sync.computers.filter(
    ({ error, problems }) =>
      error !== null || problems.some((problem) => problem.state !== "waiting"),
  ).length;
  if (attention > 0) {
    return msg`${plural({ attention }, { one: part`${{ attention }} needs you`, other: part`${{ attention }} need you` })}`;
  }
  const offline = sync.computers.filter((computer) => !computer.online).length;
  return offline > 0
    ? msg`${plural({ count }, { one: part`${{ count }} computer`, other: part`${{ count }} computers` })}, ${{ offline }} offline`
    : msg`${plural({ count }, { one: part`${{ count }} computer`, other: part`${{ count }} computers` })}`;
}

export type OtherComputerKind = "canJoin" | "canBeHome" | "elsewhere" | "tooOld" | "unreadable";

export function otherComputers(
  shown: SkillsState,
  environments: ReadonlyArray<SkillEnvironment>,
): ReadonlyArray<SkillEnvironment & { readonly kind: OtherComputerKind }> {
  const { sync } = shown;
  const inLibrary = new Set<EnvironmentId>([
    shown.environmentId,
    ...(sync.role === "home" ? sync.computers.map((computer) => computer.environmentId) : []),
    ...(sync.role === "computer" ? [sync.home.environmentId] : []),
  ]);
  return environments.flatMap((environment) => {
    if (!environment.connected || inLibrary.has(environment.environmentId)) return [];
    const kind: OtherComputerKind = !environment.supported
      ? "tooOld"
      : environment.state === null
        ? "unreadable"
        : environment.state.sync.role !== "off"
          ? "elsewhere"
          : sync.role === "home"
            ? "canJoin"
            : sync.role === "off"
              ? "canBeHome"
              : "elsewhere";
    return [{ ...environment, kind }];
  });
}

export const missingSkillsText = (count: number, folder: string): string | Msg =>
  msg`${plural({ count }, { one: part`${{ count }} skill disappeared from ${{ folder }}`, other: part`${{ count }} skills disappeared from ${{ folder }}` })}`;

export const skillSlug = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, MAX_SKILL_NAME_LENGTH);

export function skillNameProblem(
  name: string,
  skills: ReadonlyArray<Pick<LibrarySkill, "name" | "itemId">>,
  own?: string | null,
): string | Msg | null {
  if (name === "") return null;
  if (name.length > MAX_SKILL_NAME_LENGTH || !SKILL_NAME_PATTERN.test(name)) {
    return msg("Use small letters, numbers and single dashes.");
  }
  return skills.some(
    (skill) => skill.itemId !== null && skill.itemId !== own && skill.name.toLowerCase() === name,
  )
    ? msg`You already have a skill called ${{ name }}.`
    : null;
}

export function skillFileProblem(path: string, taken: ReadonlyArray<string>): string | Msg | null {
  if (path === "") return null;
  if (
    path.startsWith("/") ||
    path.includes("\\") ||
    path.length > 1024 ||
    path.split("/").some((segment) => segment.trim() === "" || segment === "." || segment === "..")
  ) {
    return msg("Use a path inside the skill's folder, such as scripts/check.sh.");
  }
  return taken.includes(path) ? msg("That file already exists.") : null;
}

export function skillPreviewText(contents: string): string {
  const head = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(contents);
  return head === null
    ? contents
    : `~~~~yaml\n${head[1]}\n~~~~\n\n${contents.slice(head[0].length)}`;
}

export interface SavedText {
  readonly contents: string;
  readonly hash: string | null;
}

export interface TextDraft {
  readonly contents: string;
  readonly base: SavedText;
  readonly replacedHash?: string | null;
}

export interface OpenText extends SavedText {
  readonly dirty: boolean;
}

export function openText(draft: TextDraft | undefined, saved: SavedText): OpenText {
  if (draft === undefined) return { ...saved, dirty: false };
  if (isUnsaved(draft)) {
    return { contents: draft.contents, hash: draft.base.hash, dirty: true };
  }
  return draft.replacedHash !== undefined && draft.replacedHash === saved.hash
    ? { ...draft.base, dirty: false }
    : { ...saved, dirty: false };
}

export const isUnsaved = (draft: TextDraft | undefined): boolean =>
  draft !== undefined && draft.contents !== draft.base.contents;

export function editText(
  draft: TextDraft | undefined,
  saved: SavedText,
  contents: string,
): TextDraft {
  const open = openText(draft, saved);
  if (draft !== undefined && open.dirty) return { ...draft, contents };
  const base = { contents: open.contents, hash: open.hash };
  return draft?.replacedHash !== undefined && base.hash === draft.base.hash
    ? { contents, base, replacedHash: draft.replacedHash }
    : { contents, base };
}

export function textSaved(
  draft: TextDraft | undefined,
  saved: { readonly contents: string; readonly hash: string; readonly replacedHash: string | null },
): TextDraft {
  return {
    contents: draft?.contents ?? saved.contents,
    base: { contents: saved.contents, hash: saved.hash },
    replacedHash: saved.replacedHash,
  };
}

const linesOf = (text: string) => (text === "" ? [] : text.replace(/\r?\n$/, "").split(/\r?\n/));

function sharedLines(left: ReadonlyArray<string>, right: ReadonlyArray<string>) {
  const pairs: Array<readonly [number, number]> = [];
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) {
    pairs.push([start, start]);
    start += 1;
  }
  let tail = 0;
  while (
    tail < left.length - start &&
    tail < right.length - start &&
    left[left.length - 1 - tail] === right[right.length - 1 - tail]
  ) {
    tail += 1;
  }
  const rows = left.length - start - tail;
  const columns = right.length - start - tail;
  if (rows > 0 && columns > 0 && rows * columns <= MAX_COMPARED_CELLS) {
    const width = columns + 1;
    const lengths = new Uint32Array((rows + 1) * width);
    for (let row = rows - 1; row >= 0; row -= 1) {
      for (let column = columns - 1; column >= 0; column -= 1) {
        lengths[row * width + column] =
          left[start + row] === right[start + column]
            ? lengths[(row + 1) * width + column + 1]! + 1
            : Math.max(lengths[(row + 1) * width + column]!, lengths[row * width + column + 1]!);
      }
    }
    let row = 0;
    let column = 0;
    while (row < rows && column < columns) {
      if (left[start + row] === right[start + column]) {
        pairs.push([start + row, start + column]);
        row += 1;
        column += 1;
      } else if (lengths[(row + 1) * width + column]! >= lengths[row * width + column + 1]!) {
        row += 1;
      } else column += 1;
    }
  }
  for (let offset = tail; offset > 0; offset -= 1) {
    pairs.push([left.length - offset, right.length - offset]);
  }
  return pairs;
}

export interface ComparedLine {
  readonly number: number;
  readonly text: string;
  readonly changed: boolean;
}

export function compareTexts(left: string, right: string) {
  const leftLines = linesOf(left);
  const rightLines = linesOf(right);
  const pairs = sharedLines(leftLines, rightLines);
  const mark = (lines: ReadonlyArray<string>, same: ReadonlySet<number>) =>
    lines.map((text, index): ComparedLine => ({
      number: index + 1,
      text,
      changed: !same.has(index),
    }));
  return {
    left: mark(leftLines, new Set(pairs.map(([row]) => row))),
    right: mark(rightLines, new Set(pairs.map(([, column]) => column))),
  };
}

export interface DiffLine {
  readonly key: string;
  readonly kind: "same" | "added" | "removed";
  readonly text: string;
}

export function diffTexts(before: string, after: string): ReadonlyArray<DiffLine> {
  const { left, right } = compareTexts(before, after);
  const lines: Array<DiffLine> = [];
  let row = 0;
  let column = 0;
  while (row < left.length || column < right.length) {
    const old = left[row];
    const next = right[column];
    if (old?.changed) {
      lines.push({ key: `-${old.number}`, kind: "removed", text: old.text });
      row += 1;
    } else if (next?.changed) {
      lines.push({ key: `+${next.number}`, kind: "added", text: next.text });
      column += 1;
    } else {
      lines.push({ key: `=${row}:${column}`, kind: "same", text: next?.text ?? old?.text ?? "" });
      row += 1;
      column += 1;
    }
  }
  return lines;
}

export function linesNearChanges<T>(
  lines: ReadonlyArray<T>,
  changed: (line: T) => boolean,
  context: number,
): ReadonlyArray<{ readonly line: T; readonly gap: boolean }> {
  const shown = new Set<number>();
  lines.forEach((line, index) => {
    if (!changed(line)) return;
    for (let near = index - context; near <= index + context; near += 1) shown.add(near);
  });
  let last = -1;
  return lines.flatMap((line, index) => {
    if (!shown.has(index)) return [];
    const gap = index - last > 1;
    last = index;
    return [{ line, gap }];
  });
}

export function revisionReasonText(reason: SkillRevision["reason"]): string | Msg {
  switch (reason) {
    case "found":
      return msg("Found in the folder");
    case "created":
      return msg({ context: "a version of a skill, in its history" })`Created`;
    case "edited":
      return msg({ context: "a version of a skill, in its history" })`Edited`;
    case "editedOutside":
      return msg("Edited outside T3 Code");
    case "installed":
      return msg("Added from a repo");
    case "updated":
      return msg("Updated from its repo");
    case "renamed":
      return msg({ context: "a version of a skill, in its history" })`Renamed`;
    case "restored":
      return msg({ context: "a version of a skill, in its history" })`Restored`;
    case "deleted":
      return msg({ context: "a version of a skill, in its history" })`Deleted`;
    case "synced":
      return msg("Came from another computer");
    case "replaced":
      return msg("Kept before it was replaced");
    case "conflict":
      return msg("Changed on another computer");
  }
}

export function orphanConflicts(state: SkillsState): ReadonlyArray<SkillSyncConflict> {
  if (state.sync.role !== "home") return [];
  const items = new Set<string>([
    ...state.skills.flatMap((skill) => (skill.itemId === null ? [] : [skill.itemId])),
    ...state.instructions.texts.map((text) => text.itemId),
  ]);
  return state.sync.conflicts.filter((conflict) => !items.has(conflict.itemId));
}

export const itemConflicts = (state: SkillsState, itemId: string | null) =>
  state.sync.role === "home"
    ? state.sync.conflicts.filter((conflict) => conflict.itemId === itemId)
    : [];

export function installSelection(
  found: ReadonlyArray<SkillPreviewItem>,
  ticked: ReadonlySet<string>,
) {
  const chosen = found.filter((item) => ticked.has(item.name));
  const names = (items: ReadonlyArray<SkillPreviewItem>) => items.map((item) => item.name);
  return {
    skills: names(chosen),
    replace: names(chosen.filter((item) => item.existing !== undefined)),
    scripts: names(chosen.filter((item) => item.scripts)),
  };
}

export function installOutcomeText(status: SkillInstallOutcome["status"]): string | Msg {
  switch (status) {
    case "installed":
      return msg({ context: "a skill was added to the library" })`Added`;
    case "exists":
      return msg("Not added. You already have a skill with this name.");
    case "skipped":
      return msg("Not in the repo anymore.");
    case "failed":
      return msg("Could not be added.");
  }
}

export function joinGroups(preview: SkillsJoinPreviewResult) {
  const having = (action: SkillsJoinPreviewResult["items"][number]["action"]) =>
    preview.items.filter((item) => item.action === action);
  return {
    added: having("add"),
    replaced: having("replace"),
    same: having("same"),
    scripts: preview.items.filter((item) => item.scripts && item.action !== "same"),
    instructionFiles: preview.instructions.filter((target) => target.status === "notShared"),
  };
}

export function joinInput(
  preview: SkillsJoinPreviewResult,
  homeEnvironmentId: EnvironmentId,
  kept: ReadonlySet<string>,
  shared: ReadonlySet<ProviderDriverKind>,
) {
  return {
    kind: "join" as const,
    homeEnvironmentId,
    replace: preview.items.flatMap((item) =>
      item.action === "replace" && !kept.has(item.itemId) ? [item.itemId] : [],
    ),
    shareInstructions: preview.instructions.flatMap((target) =>
      shared.has(target.driver) ? [target.driver] : [],
    ),
  };
}

export function askAgentPrompt(input: {
  readonly state: SkillsState;
  readonly request: string;
  readonly skill: Pick<LibrarySkill, "name" | "folder"> | null;
  readonly instructionsPath: string | null;
}): string {
  const { state, skill, instructionsPath, request } = input;
  const separator = state.libraryFolder.includes("\\") ? "\\" : "/";
  const where =
    skill !== null
      ? `Work on the agent skill "${skill.name}". Its folder is ${skill.folder} and its main file is ${skill.folder}${separator}${SKILL_FILE}. Read it first.`
      : instructionsPath !== null
        ? `Work on my agent instructions in ${instructionsPath}. Read the file first.`
        : `Work on my agent skill library. Each folder in ${state.libraryFolder} is one skill, with a ${SKILL_FILE} as its main file.`;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a prompt for an agent, which stays English
  return `${where} Edit the files in place. T3 Code keeps older versions and syncs the changes.\n\n${request.trim()}`;
}
