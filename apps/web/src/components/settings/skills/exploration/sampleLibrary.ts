import { useSyncExternalStore } from "react";

export type SampleSyncState =
  | "current"
  | "waiting"
  | "updating"
  | "conflict"
  | "notInstalled"
  | "needsApproval";

export interface SampleComputer {
  readonly id: string;
  readonly name: string;
  readonly kind: "laptop" | "desktop" | "server";
  readonly home: boolean;
  readonly online: boolean;
  readonly lastSeen: string;
  readonly syncEnabled: boolean;
  readonly providers: ReadonlyArray<string>;
}

export interface SampleFile {
  readonly path: string;
  readonly contents: string;
  readonly script: boolean;
}

export interface SampleRevision {
  readonly id: string;
  readonly when: string;
  readonly by: string;
  readonly summary: string;
}

export interface SampleConflict {
  readonly computerId: string;
  readonly when: string;
  readonly theirs: string;
}

export interface SampleSkill {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly files: ReadonlyArray<SampleFile>;
  readonly source: string | null;
  readonly updateAvailable: boolean;
  readonly words: number;
  readonly usesLast30Days: number;
  readonly usesTotal: number;
  readonly lastUsed: string;
  readonly edited: string;
  readonly sync: Readonly<Record<string, SampleSyncState>>;
  readonly conflict: SampleConflict | null;
  readonly history: ReadonlyArray<SampleRevision>;
}

export interface SampleInstructions {
  readonly shared: string;
  readonly byComputer: Readonly<Record<string, string>>;
  readonly byProvider: Readonly<Record<string, string>>;
}

export interface SampleRepoSkill {
  readonly name: string;
  readonly description: string;
  readonly files: number;
  readonly scripts: boolean;
}

export interface SampleActivity {
  readonly id: string;
  readonly when: string;
  readonly by: string;
  readonly text: string;
  readonly skillId: string | null;
}

export interface SampleLibrary {
  readonly computers: ReadonlyArray<SampleComputer>;
  readonly skills: ReadonlyArray<SampleSkill>;
  readonly deleted: ReadonlyArray<SampleSkill>;
  readonly instructions: SampleInstructions;
  readonly activity: ReadonlyArray<SampleActivity>;
}

export const SAMPLE_REPO = "mattpocock/skills";
export const SAMPLE_REPO_SKILLS: ReadonlyArray<SampleRepoSkill> = [
  {
    name: "tdd",
    description: "Test-driven development, one failing test at a time.",
    files: 5,
    scripts: false,
  },
  {
    name: "diagnosing-bugs",
    description: "Reproduce, narrow down and explain a bug before fixing it.",
    files: 4,
    scripts: true,
  },
  {
    name: "write-a-prd",
    description: "Interview the user, then write a product brief.",
    files: 1,
    scripts: false,
  },
  {
    name: "code-review",
    description: "Review a diff for correctness, naming and tests.",
    files: 3,
    scripts: false,
  },
  {
    name: "prototype",
    description: "Build a throwaway version to answer one question.",
    files: 2,
    scripts: false,
  },
];

const computers: ReadonlyArray<SampleComputer> = [
  {
    id: "studio",
    name: "Studio",
    kind: "server",
    home: true,
    online: true,
    lastSeen: "now",
    syncEnabled: true,
    providers: ["Claude", "Codex", "OpenCode"],
  },
  {
    id: "macbook",
    name: "MacBook Pro",
    kind: "laptop",
    home: false,
    online: true,
    lastSeen: "now",
    syncEnabled: true,
    providers: ["Claude", "Codex", "Cursor"],
  },
  {
    id: "desktop",
    name: "Desktop",
    kind: "desktop",
    home: false,
    online: false,
    lastSeen: "9 hours ago",
    syncEnabled: true,
    providers: ["Claude", "Codex"],
  },
  {
    id: "work",
    name: "Work laptop",
    kind: "laptop",
    home: false,
    online: true,
    lastSeen: "now",
    syncEnabled: false,
    providers: ["Claude"],
  },
];

const text = (name: string, description: string, body: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

interface Seed {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly extra?: ReadonlyArray<SampleFile>;
  readonly source?: string;
  readonly updateAvailable?: boolean;
  readonly words: number;
  readonly uses: readonly [last30: number, total: number, last: string];
  readonly edited: string;
  readonly sync?: Readonly<Record<string, SampleSyncState>>;
  readonly conflict?: SampleConflict;
  readonly history?: ReadonlyArray<SampleRevision>;
}

const prsBody = `# Pull requests

Open a pull request the reviewer can check in two minutes.

## Before you open it

1. Rebase on the base branch and read your own diff once.
2. Run the checks the project names. Say which ones you skipped.
3. Take before and after screenshots for anything a user can see.

## The description

- Start with the problem, in a sentence or two.
- Then say what changed and why this way.
- End with how you checked it.

Keep the title under 70 characters.`;

const seeds: ReadonlyArray<Seed> = [
  {
    name: "prs",
    description: "Open a pull request, or write its description or a reply.",
    body: prsBody,
    extra: [
      { path: "template.md", contents: "## Problem\n\n## Change\n\n## Checks\n", script: false },
    ],
    words: 412,
    uses: [96, 537, "today"],
    edited: "12 minutes ago",
    sync: { macbook: "conflict", desktop: "waiting" },
    conflict: {
      computerId: "macbook",
      when: "8 minutes ago",
      theirs: text(
        "prs",
        "Open a pull request, or write its description or a reply.",
        prsBody
          .replace("Keep the title under 70 characters.", "Use a conventional commit title.")
          .replace("a sentence or two", "one sentence"),
      ),
    },
    history: [
      {
        id: "prs-3",
        when: "12 minutes ago",
        by: "You, on Studio",
        summary: "Shortened the title rule",
      },
      {
        id: "prs-2",
        when: "3 days ago",
        by: "Claude, in a thread",
        summary: "Added screenshots step",
      },
      { id: "prs-1", when: "2 months ago", by: "You, on MacBook Pro", summary: "Created" },
    ],
  },
  {
    name: "code-review",
    description: "Review code changes for bugs, with two reviewers.",
    body: "# Code review\n\nFind bugs that would reach a user. Skip style.\n\n## Steps\n\n1. Read the diff once without commenting.\n2. For each finding, name the input that breaks it.\n3. Drop anything you can't show.",
    words: 688,
    uses: [41, 154, "today"],
    edited: "yesterday",
    sync: { desktop: "waiting" },
  },
  {
    name: "visual-evidence",
    description: "Capture before and after images or video of a UI change.",
    body: "# Visual evidence\n\nShow the change, not the whole app.\n\n- Same window size before and after.\n- Label both.\n- Use video only for motion.",
    extra: [
      {
        path: "scripts/capture.sh",
        contents: '#!/bin/sh\nset -eu\nnode scripts/capture.mjs "$1" --out "${2:-shot.png}"\n',
        script: true,
      },
      {
        path: "scripts/capture.mjs",
        contents:
          "import { chromium } from 'playwright';\n\nconst browser = await chromium.launch();\n",
        script: true,
      },
    ],
    words: 954,
    uses: [38, 140, "today"],
    edited: "4 days ago",
  },
  {
    name: "tdd",
    description: "Test-driven development, one failing test at a time.",
    body: "# Test-driven development\n\nWrite one failing test. Make it pass. Tidy up. Repeat.",
    source: SAMPLE_REPO,
    updateAvailable: true,
    words: 530,
    uses: [3, 22, "6 days ago"],
    edited: "3 weeks ago",
  },
  {
    name: "grilling",
    description: "Stress-test a plan by asking hard questions, one at a time.",
    body: "# Grilling\n\nAsk one question. Wait. Follow the weakest part of the answer.",
    source: SAMPLE_REPO,
    words: 210,
    uses: [2, 9, "2 weeks ago"],
    edited: "3 weeks ago",
  },
  {
    name: "design-a-codebase",
    description: "Decide where complexity should live before writing code.",
    body: "# Design a codebase\n\nPrefer deep modules: small interface, lots of behaviour behind it.",
    source: SAMPLE_REPO,
    words: 2310,
    uses: [0, 1, "3 months ago"],
    edited: "5 months ago",
  },
  {
    name: "release-notes",
    description: "Turn merged pull requests into notes users can read.",
    body: "# Release notes\n\nLead with what a user can now do. Group by surface. Leave out refactors.",
    extra: [
      {
        path: "examples/november.md",
        contents: "# November\n\nSearch is faster.\n",
        script: false,
      },
    ],
    words: 366,
    uses: [6, 31, "3 days ago"],
    edited: "2 weeks ago",
    sync: { macbook: "updating", desktop: "waiting" },
  },
  {
    name: "clean-storage",
    description: "Find large files that are safe to delete.",
    body: "# Clean storage\n\nList candidates with sizes. Never delete without a yes.",
    extra: [{ path: "scan.py", contents: "import os\n\nprint(os.getcwd())\n", script: true }],
    words: 480,
    uses: [1, 4, "3 weeks ago"],
    edited: "1 month ago",
    sync: { desktop: "notInstalled" },
  },
  {
    name: "migrate-to-v2",
    description: "Move a service to the v2 API.",
    body: "# Migrate to v2\n\nFollow the old endpoint list from top to bottom.",
    words: 3120,
    uses: [0, 0, "never"],
    edited: "8 months ago",
  },
  {
    name: "plain-words",
    description: "Say it again in plain language.",
    body: "# Plain words\n\nRewrite your last message for someone who has never seen this code.",
    words: 46,
    uses: [11, 63, "yesterday"],
    edited: "2 months ago",
  },
];

const defaultSync: Readonly<Record<string, SampleSyncState>> = {
  studio: "current",
  macbook: "current",
  desktop: "current",
  work: "needsApproval",
};

const skills = seeds.map((seed): SampleSkill => ({
  id: seed.name,
  name: seed.name,
  description: seed.description,
  files: [
    { path: "SKILL.md", contents: text(seed.name, seed.description, seed.body), script: false },
    ...(seed.extra ?? []),
  ],
  source: seed.source ?? null,
  updateAvailable: seed.updateAvailable ?? false,
  words: seed.words,
  usesLast30Days: seed.uses[0],
  usesTotal: seed.uses[1],
  lastUsed: seed.uses[2],
  edited: seed.edited,
  sync: { ...defaultSync, ...seed.sync },
  conflict: seed.conflict ?? null,
  history: seed.history ?? [
    { id: `${seed.name}-1`, when: seed.edited, by: "You, on Studio", summary: "Edited" },
  ],
}));

const initial: SampleLibrary = {
  computers,
  skills,
  deleted: [],
  instructions: {
    shared:
      "# How I work\n\nKeep answers short and in plain words.\n\n## Code\n\n- Prefer TypeScript and Bun.\n- Don't write comments unless the code can't say it.\n- Run the project's checks before you say it's done.\n\n## Ask first\n\nAsk before you delete data, deploy, or send anything to other people.\n",
    byComputer: {
      studio: "## This computer\n\nThis is the always-on server. Heavy builds run in the cloud.\n",
      macbook: "",
      desktop: "## This computer\n\nThe GPU is free for local models.\n",
      work: "## This computer\n\nWork projects only. Never push to personal repos.\n",
    },
    byProvider: {
      Claude: "",
      Codex: "Use `apply_patch` for edits.\n",
      OpenCode: "",
      Cursor: "",
    },
  },
  activity: [
    {
      id: "a1",
      when: "8 minutes ago",
      by: "MacBook Pro",
      text: "Edited prs while Studio also had a change",
      skillId: "prs",
    },
    { id: "a2", when: "12 minutes ago", by: "You, on Studio", text: "Edited prs", skillId: "prs" },
    {
      id: "a3",
      when: "yesterday",
      by: "Claude, in a thread",
      text: "Edited code-review",
      skillId: "code-review",
    },
    {
      id: "a4",
      when: "4 days ago",
      by: "You, on MacBook Pro",
      text: "Edited visual-evidence",
      skillId: "visual-evidence",
    },
    {
      id: "a5",
      when: "3 weeks ago",
      by: "You, on Studio",
      text: "Installed tdd, grilling and design-a-codebase from mattpocock/skills",
      skillId: "tdd",
    },
  ],
};

let library = initial;
const listeners = new Set<() => void>();

function commit(next: SampleLibrary, entry?: Omit<SampleActivity, "id" | "when">) {
  library = entry
    ? {
        ...next,
        activity: [
          { ...entry, id: `a${Date.now()}-${next.activity.length}`, when: "just now" },
          ...next.activity,
        ],
      }
    : next;
  for (const listener of listeners) listener();
}

const YOU = "You, on Studio";

const afterEdit = (): SampleSkill["sync"] =>
  Object.fromEntries(
    library.computers.map((computer) => [
      computer.id,
      !computer.syncEnabled ? "needsApproval" : computer.online ? "current" : "waiting",
    ]),
  );

const patchSkill = (id: string, patch: (skill: SampleSkill) => SampleSkill) => ({
  ...library,
  skills: library.skills.map((skill) => (skill.id === id ? patch(skill) : skill)),
});

const revision = (skill: SampleSkill, summary: string): SampleSkill["history"] => [
  { id: `${skill.id}-${skill.history.length + 1}`, when: "just now", by: YOU, summary },
  ...skill.history,
];

export const sampleActions = {
  reset: () => commit(initial),
  saveFile: (id: string, path: string, contents: string) =>
    commit(
      patchSkill(id, (skill) => ({
        ...skill,
        files: skill.files.map((file) => (file.path === path ? { ...file, contents } : file)),
        edited: "just now",
        sync: afterEdit(),
        history: revision(skill, `Edited ${path}`),
      })),
      { by: YOU, text: `Edited ${id}`, skillId: id },
    ),
  createSkill: (name: string, description: string) => {
    const skill: SampleSkill = {
      id: name,
      name,
      description,
      files: [
        { path: "SKILL.md", contents: text(name, description, "# Instructions\n"), script: false },
      ],
      source: null,
      updateAvailable: false,
      words: 4,
      usesLast30Days: 0,
      usesTotal: 0,
      lastUsed: "never",
      edited: "just now",
      sync: defaultSync,
      conflict: null,
      history: [{ id: `${name}-1`, when: "just now", by: YOU, summary: "Created" }],
    };
    commit(
      {
        ...library,
        skills: [
          { ...skill, sync: afterEdit() },
          ...library.skills.filter((other) => other.id !== name),
        ],
      },
      { by: YOU, text: `Created ${name}`, skillId: name },
    );
  },
  deleteSkill: (id: string) => {
    const skill = library.skills.find((candidate) => candidate.id === id);
    if (!skill) return;
    commit(
      {
        ...library,
        skills: library.skills.filter((other) => other.id !== id),
        deleted: [skill, ...library.deleted],
      },
      { by: YOU, text: `Deleted ${id}`, skillId: null },
    );
  },
  restoreSkill: (id: string) => {
    const skill = library.deleted.find((candidate) => candidate.id === id);
    if (!skill) return;
    commit(
      {
        ...library,
        deleted: library.deleted.filter((other) => other.id !== id),
        skills: [{ ...skill, history: revision(skill, "Restored") }, ...library.skills],
      },
      { by: YOU, text: `Restored ${id}`, skillId: id },
    );
  },
  resolveConflict: (id: string, choice: "mine" | "theirs" | "both") => {
    const skill = library.skills.find((candidate) => candidate.id === id);
    if (!skill?.conflict) return;
    const { theirs, computerId } = skill.conflict;
    const computer = library.computers.find((candidate) => candidate.id === computerId)?.name ?? "";
    const withTheirs = (target: SampleSkill): SampleSkill => ({
      ...target,
      files: target.files.map((file) =>
        file.path === "SKILL.md" ? { ...file, contents: theirs } : file,
      ),
    });
    const settled: SampleSkill = {
      ...skill,
      conflict: null,
      edited: "just now",
      sync: afterEdit(),
      history: revision(
        skill,
        choice === "mine"
          ? "Kept the Studio version"
          : choice === "theirs"
            ? `Used the ${computer} version`
            : "Kept both versions",
      ),
    };
    const next = patchSkill(id, () => (choice === "theirs" ? withTheirs(settled) : settled));
    commit(
      choice === "both"
        ? {
            ...next,
            skills: next.skills.flatMap((other) =>
              other.id === id
                ? [other, { ...withTheirs(settled), id: `${id}-2`, name: `${id}-2` }]
                : [other],
            ),
          }
        : next,
      { by: YOU, text: `Settled the ${id} conflict`, skillId: id },
    );
  },
  updateFromSource: (id: string) =>
    commit(
      patchSkill(id, (skill) => ({
        ...skill,
        updateAvailable: false,
        edited: "just now",
        history: revision(skill, `Updated from ${skill.source}`),
      })),
      { by: YOU, text: `Updated ${id}`, skillId: id },
    ),
  install: (names: ReadonlyArray<string>) => {
    const added = SAMPLE_REPO_SKILLS.filter((skill) => names.includes(skill.name)).map(
      (item): SampleSkill => ({
        id: item.name,
        name: item.name,
        description: item.description,
        files: [
          {
            path: "SKILL.md",
            contents: text(item.name, item.description, `# ${item.name}`),
            script: false,
          },
        ],
        source: SAMPLE_REPO,
        updateAvailable: false,
        words: 320,
        usesLast30Days: 0,
        usesTotal: 0,
        lastUsed: "never",
        edited: "just now",
        sync: { studio: "current", macbook: "current", desktop: "waiting", work: "needsApproval" },
        conflict: null,
        history: [
          {
            id: `${item.name}-1`,
            when: "just now",
            by: YOU,
            summary: `Installed from ${SAMPLE_REPO}`,
          },
        ],
      }),
    );
    commit(
      {
        ...library,
        skills: [...added, ...library.skills.filter((skill) => !names.includes(skill.name))],
      },
      {
        by: YOU,
        text: `Installed ${names.join(", ")} from ${SAMPLE_REPO}`,
        skillId: added[0]?.id ?? null,
      },
    );
  },
  setInstructions: (
    part:
      | { readonly kind: "shared" }
      | { readonly kind: "computer"; readonly id: string }
      | { readonly kind: "provider"; readonly name: string },
    contents: string,
  ) =>
    commit(
      {
        ...library,
        instructions:
          part.kind === "shared"
            ? { ...library.instructions, shared: contents }
            : part.kind === "computer"
              ? {
                  ...library.instructions,
                  byComputer: { ...library.instructions.byComputer, [part.id]: contents },
                }
              : {
                  ...library.instructions,
                  byProvider: { ...library.instructions.byProvider, [part.name]: contents },
                },
      },
      { by: YOU, text: "Edited instructions", skillId: null },
    ),
  enableSync: (computerId: string) =>
    commit(
      {
        ...library,
        computers: library.computers.map((computer) =>
          computer.id === computerId ? { ...computer, syncEnabled: true } : computer,
        ),
        skills: library.skills.map((skill) => ({
          ...skill,
          sync: { ...skill.sync, [computerId]: "current" },
        })),
      },
      { by: YOU, text: `Turned on sync for ${computerId}`, skillId: null },
    ),
};

export function useSampleLibrary(): SampleLibrary {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => library,
  );
}
