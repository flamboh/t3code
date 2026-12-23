import { useState } from "react";

import type { SampleComputer, SampleLibrary, SampleSkill, SampleSyncState } from "./sampleLibrary";

export type CellState = SampleSyncState | "off";

export const STATE_LABELS: Record<CellState, string> = {
  current: "Up to date",
  waiting: "Waiting",
  updating: "Updating",
  conflict: "Conflict",
  notInstalled: "Not installed",
  needsApproval: "Needs your OK",
  off: "Sync off",
};

export const EXISTING_ON_COMPUTER: Readonly<Record<string, ReadonlyArray<string>>> = {
  work: ["code-review", "plain-words"],
};

export const copyKey = (skillId: string, computerId: string) => `${computerId}:${skillId}`;

export function useDrafts() {
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  return {
    values,
    set: (key: string, value: string) => setValues((current) => ({ ...current, [key]: value })),
    clear: (prefix: string) =>
      setValues((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(prefix))),
      ),
  };
}

export type Drafts = ReturnType<typeof useDrafts>;

export const skillDraftPrefix = (skillId: string) => `skill:${skillId}:`;

export const unsavedFiles = (skill: SampleSkill, drafts: Drafts) =>
  skill.files.filter((file) => {
    const draft = drafts.values[`${skillDraftPrefix(skill.id)}${file.path}`];
    return draft !== undefined && draft !== file.contents;
  });

export interface ComputersPage {
  readonly library: SampleLibrary;
  readonly home: SampleComputer;
  readonly drafts: Drafts;
  readonly syncOn: (computer: SampleComputer) => boolean;
  readonly skillState: (skill: SampleSkill, computer: SampleComputer) => CellState;
  readonly instructionsState: (computer: SampleComputer) => CellState;
  readonly openSkill: (id: string) => void;
  readonly openConflict: (id: string) => void;
  readonly openComputer: (id: string) => void;
  readonly instructionsSaved: (computers: ReadonlyArray<SampleComputer>) => void;
  readonly openInstructions: () => void;
  readonly openTurnOn: (computerId: string) => void;
  readonly turnOff: (computer: SampleComputer) => void;
  readonly putOn: (skill: SampleSkill, computer: SampleComputer) => void;
  readonly takeOff: (skill: SampleSkill, computer: SampleComputer) => void;
  readonly deleteSkills: (ids: ReadonlyArray<string>) => void;
}

export const isDifferent = (state: CellState) => state !== "current" && state !== "off";

export const hasScripts = (skill: SampleSkill) => skill.files.some((file) => file.script);

export const presence = (computer: SampleComputer) =>
  computer.online ? "Online" : `Seen ${computer.lastSeen}`;

export function stateSentence(
  state: CellState,
  subject: string,
  computer: SampleComputer,
  home: SampleComputer,
): string {
  switch (state) {
    case "current":
      return computer.home
        ? "This is the main copy. The other computers follow it."
        : `Same as the copy on ${home.name}.`;
    case "waiting":
      return `${computer.name} is offline. It gets the latest ${subject} when it comes back.`;
    case "updating":
      return `The latest ${subject} is on its way to ${computer.name}.`;
    case "conflict":
      return `${subject} was edited on ${computer.name} and ${home.name} at the same time. Pick what to keep.`;
    case "notInstalled":
      return `${subject} is in your library but not on ${computer.name}.`;
    case "needsApproval":
      return `${computer.name} needs your OK before it gets ${subject}.`;
    case "off":
      return `${computer.name} does not follow your library yet. You see what changes before you turn sync on.`;
  }
}
