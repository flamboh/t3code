import {
  EnvironmentId,
  ProviderDriverKind,
  SkillItemId,
  type SkillsState,
  type SkillSyncState,
} from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  compareTexts,
  diffTexts,
  editText,
  itemStatus,
  joinInput,
  openText,
  type SkillEnvironment,
  skillLibraries,
  skillNameProblem,
  skillSlug,
  sumSkillUses,
  textSaved,
} from "./skillLibrary.ts";

const environment = (
  id: string,
  sync: SkillSyncState | null,
  options: Partial<SkillEnvironment> = {},
): SkillEnvironment => {
  const environmentId = EnvironmentId.make(id);
  return {
    environmentId,
    label: id,
    connected: true,
    supported: true,
    error: null,
    state: sync === null ? null : library(id, sync),
    ...options,
  };
};

const library = (id: string, sync: SkillSyncState): SkillsState => ({
  environmentId: EnvironmentId.make(id),
  computer: id,
  libraryFolder: "/home/me/.agents/skills",
  skills: [],
  deleted: [],
  missing: [],
  instructions: { texts: [], targets: [] },
  sync,
});

const off: SkillSyncState = { role: "off", notice: null };
const home: SkillSyncState = { role: "home", computers: [], conflicts: [] };
const joined = (to: string, movedTo: string | null = null): SkillSyncState => ({
  role: "computer",
  home: { environmentId: EnvironmentId.make(to), label: to },
  connection: "online",
  error: null,
  movedTo: movedTo === null ? null : { environmentId: EnvironmentId.make(movedTo), label: movedTo },
  lastSyncedAt: null,
  problems: [],
});
const primary = EnvironmentId.make("laptop");
const shown = (...environments: ReadonlyArray<SkillEnvironment>) =>
  skillLibraries(environments, primary).choices.map(({ environmentId, name, role }) => [
    environmentId,
    name,
    role,
  ]);

describe("skillLibraries", () => {
  it("shows the home computer once for everything that follows it", () => {
    expect(
      shown(
        environment("laptop", joined("server")),
        environment("server", home),
        environment("desk", joined("old", "server")),
      ),
    ).toEqual([["server", "server", "home"]]);
  });

  it("names an unreachable home, and lists a separate library too", () => {
    expect(shown(environment("work", home), environment("laptop", joined("server")))).toEqual([
      ["laptop", "server", "computer"],
      ["work", "work", "home"],
    ]);
  });

  it("falls back to the primary computer only when every answer is in", () => {
    expect(shown(environment("server", off), environment("laptop", off))).toEqual([
      ["laptop", "laptop", "off"],
    ]);
    expect(shown(environment("server", null), environment("laptop", off))).toEqual([]);
    expect(
      shown(environment("server", home, { supported: false }), environment("laptop", off)),
    ).toEqual([["laptop", "laptop", "off"]]);
  });
});

describe("text drafts", () => {
  const disk = { contents: "one", hash: "h1" };

  it("saves over the version the edit started from, not a newer one", () => {
    const draft = editText(undefined, disk, "mine");
    expect(openText(draft, { contents: "theirs", hash: "h2" })).toEqual({
      contents: "mine",
      hash: "h1",
      dirty: true,
    });
  });

  it("shows saved text until the server has it, then follows the server", () => {
    const draft = textSaved(editText(undefined, disk, "mine"), {
      contents: "mine",
      hash: "h2",
      replacedHash: "h1",
    });
    expect(openText(draft, disk)).toEqual({ contents: "mine", hash: "h2", dirty: false });
    expect(openText(draft, { contents: "outside", hash: "h3" })).toEqual({
      contents: "outside",
      hash: "h3",
      dirty: false,
    });
  });

  it("keeps typing that happened during a save", () => {
    const typing = editText(editText(undefined, disk, "mine"), disk, "mine and more");
    const draft = textSaved(typing, { contents: "mine", hash: "h2", replacedHash: "h1" });
    expect(openText(draft, disk)).toEqual({
      contents: "mine and more",
      hash: "h2",
      dirty: true,
    });
  });
});

describe("comparing texts", () => {
  it("marks only the lines that differ", () => {
    const changed = (lines: ReadonlyArray<{ changed: boolean; text: string }>) =>
      lines.filter((line) => line.changed).map((line) => line.text);
    const { left, right } = compareTexts("a\nb\nc\nd\n", "a\nc\nx\nd\n");
    expect([changed(left), changed(right)]).toEqual([["b"], ["x"]]);
    expect(diffTexts("a\nb\nc", "a\nB\nc").map(({ kind, text }) => `${kind} ${text}`)).toEqual([
      "same a",
      "removed b",
      "added B",
      "same c",
    ]);
  });

  it("stays quick on two large files with nothing in common", () => {
    const lines = (word: string) =>
      Array.from({ length: 20_000 }, (_, index) => `${word} ${index}`).join("\n");
    const { left } = compareTexts(`same\n${lines("a")}\nend`, `same\n${lines("b")}\nend`);
    expect(left.filter((line) => !line.changed).map((line) => line.text)).toEqual(["same", "end"]);
  });
});

it("makes a folder name from free text and refuses a taken one", () => {
  expect(skillSlug("  Café Notes: v2 ")).toBe("cafe-notes-v2-");
  expect(skillNameProblem("release-", [])).not.toBeNull();
  const itemId = SkillItemId.make("1");
  expect(skillNameProblem("release", [{ name: "Release", itemId }])).not.toBeNull();
  expect(skillNameProblem("release", [{ name: "Release", itemId }], itemId)).toBeNull();
  expect(skillNameProblem("release", [{ name: "release", itemId: null }])).toBeNull();
});

it("replaces only what stayed ticked, and leaves instruction files alone by default", () => {
  const item = (id: string, action: "add" | "same" | "replace") => ({
    itemId: SkillItemId.make(id),
    name: id,
    scripts: false,
    action,
    copies: [],
  });
  const codex = ProviderDriverKind.make("codex");
  const preview = {
    home: "server",
    items: [item("new", "add"), item("mine", "replace"), item("other", "replace")],
    onlyHere: [],
    instructions: [{ driver: codex, path: "", status: "notShared" as const, contents: "x" }],
  };
  expect(joinInput(preview, primary, new Set(["mine"]), new Set())).toMatchObject({
    replace: ["other"],
    shareInstructions: [],
  });
});

it("adds up uses from every computer", () => {
  const usage = (uses: number, lastUsedAt: string) => ({
    since: null,
    skills: [{ name: "review", uses, usesLast30Days: uses, lastUsedAt }],
  });
  expect(
    sumSkillUses([null, usage(2, "2026-02-01"), usage(3, "2026-01-01")])?.get("review"),
  ).toEqual({ uses: 5, usesLast30Days: 5, lastUsedAt: "2026-02-01" });
  expect(sumSkillUses([null])).toBeNull();
});

it("puts a conflict ahead of a computer that is only offline", () => {
  const itemId = SkillItemId.make("1");
  const computer = (id: string, online: boolean, state: "waiting" | "conflict") => ({
    environmentId: EnvironmentId.make(id),
    label: id,
    online,
    lastSeenAt: null,
    error: null,
    problems: [{ itemId, name: "review", state }],
  });
  const state = library("server", {
    role: "home",
    conflicts: [],
    computers: [computer("laptop", false, "waiting"), computer("desk", true, "conflict")],
  });
  expect(itemStatus(state, itemId, "en", mSource)).toMatchObject({
    tone: "warning",
    text: "desk has a different version.",
  });
});
