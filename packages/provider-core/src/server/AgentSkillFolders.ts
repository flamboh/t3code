import { ProviderDriverKind } from "@t3tools/contracts";

export const STANDARD_SKILL_FOLDER = ".agents/skills";

interface AgentFolders {
  readonly home: ReadonlyArray<string>;
  readonly instructions?: string;
}

const AGENTS: Readonly<Record<string, AgentFolders>> = {
  claudeAgent: {
    home: [".claude/skills"],
    instructions: ".claude/CLAUDE.md",
  },
  codex: {
    home: [STANDARD_SKILL_FOLDER, ".codex/skills"],
    instructions: ".codex/AGENTS.md",
  },
  cursor: {
    home: [".cursor/skills", STANDARD_SKILL_FOLDER, ".codex/skills", ".claude/skills"],
  },
  opencode: {
    home: [".config/opencode/skills", ".claude/skills", STANDARD_SKILL_FOLDER],
    instructions: ".config/opencode/AGENTS.md",
  },
  antigravity: {
    home: [".gemini/config/skills", ".gemini/antigravity-cli/skills"],
    instructions: ".gemini/GEMINI.md",
  },
  pi: {
    home: [".pi/agent/skills", STANDARD_SKILL_FOLDER],
    instructions: ".pi/agent/AGENTS.md",
  },
  fx: {
    home: [
      ".fx/skills",
      ".config/opencode/skills",
      ".codex/skills",
      ".claude/skills",
      STANDARD_SKILL_FOLDER,
      ".claw/skills",
    ],
    instructions: ".fx/AGENTS.md",
  },
  kiro: {
    home: [".kiro/skills", STANDARD_SKILL_FOLDER],
    instructions: ".kiro/steering/AGENTS.md",
  },
};

const agentEntries = Object.entries(AGENTS).map(([driver, folders]) => ({
  driver: ProviderDriverKind.make(driver),
  ...folders,
}));

export interface AgentSkillFolders {
  readonly driver: ProviderDriverKind;
  readonly home: ReadonlyArray<string>;
}

export interface AgentInstructionFile {
  readonly driver: ProviderDriverKind;
  readonly path: string;
}

export function agentSkillFolders(): ReadonlyArray<AgentSkillFolders> {
  return agentEntries.map(({ driver, home }) => ({ driver, home }));
}

export function agentInstructionFiles(): ReadonlyArray<AgentInstructionFile> {
  return agentEntries.flatMap(({ driver, instructions }) =>
    instructions === undefined ? [] : [{ driver, path: instructions }],
  );
}

export function agentSkillFolderRoots(): ReadonlyArray<string> {
  return [...new Set([STANDARD_SKILL_FOLDER, ...agentEntries.flatMap(({ home }) => home)])];
}
