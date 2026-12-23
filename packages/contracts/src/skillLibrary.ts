import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderDriverKind } from "./providerInstance.ts";
import { SkillFileEntry } from "./skills.ts";

export const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_SKILL_NAME_LENGTH = 64;
export const MAX_SKILL_TEXT_BYTES = 1024 * 1024;

export const SkillName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(MAX_SKILL_NAME_LENGTH),
  Schema.isPattern(SKILL_NAME_PATTERN),
);
export type SkillName = typeof SkillName.Type;

export const SkillId = TrimmedNonEmptyString.pipe(Schema.brand("SkillId"));
export type SkillId = typeof SkillId.Type;

export const SkillRevisionId = TrimmedNonEmptyString.pipe(Schema.brand("SkillRevisionId"));
export type SkillRevisionId = typeof SkillRevisionId.Type;

export const SkillFilePath = TrimmedNonEmptyString.check(
  Schema.isMaxLength(1024),
  Schema.makeFilter((path: string) =>
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((part) => part === "" || part === "." || part === "..")
      ? "A file path must stay inside the skill's folder."
      : true,
  ),
);
export type SkillFilePath = typeof SkillFilePath.Type;

export const SkillItemId = TrimmedNonEmptyString.pipe(Schema.brand("SkillItemId"));
export type SkillItemId = typeof SkillItemId.Type;

export const LibrarySkill = Schema.Struct({
  id: SkillId,
  itemId: Schema.NullOr(SkillItemId),
  name: TrimmedNonEmptyString,
  description: Schema.String,
  folder: Schema.String,
  linkTarget: Schema.optional(Schema.String),
  linkedFolders: Schema.Array(Schema.String),
  agents: Schema.Array(ProviderDriverKind),
  hash: Schema.String,
  files: Schema.Array(SkillFileEntry),
  filesTruncated: Schema.Boolean,
  scripts: Schema.Boolean,
  words: NonNegativeInt,
  updatedAt: IsoDateTime,
  source: Schema.optional(Schema.String),
  editedSinceInstall: Schema.Boolean,
  sameNameIds: Schema.Array(SkillId),
});
export type LibrarySkill = typeof LibrarySkill.Type;

export const DeletedSkill = Schema.Struct({
  revisionId: SkillRevisionId,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  deletedAt: IsoDateTime,
  replacedAt: Schema.optional(Schema.String),
});
export type DeletedSkill = typeof DeletedSkill.Type;

export const InstructionsPart = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("shared") }),
  Schema.Struct({ kind: Schema.Literal("computer"), environmentId: EnvironmentId }),
  Schema.Struct({ kind: Schema.Literal("provider"), driver: ProviderDriverKind }),
]);
export type InstructionsPart = typeof InstructionsPart.Type;

export const InstructionsText = Schema.Struct({
  part: InstructionsPart,
  itemId: SkillItemId,
  path: Schema.String,
  contents: Schema.String,
  hash: Schema.NullOr(Schema.String),
});
export type InstructionsText = typeof InstructionsText.Type;

export const InstructionsTarget = Schema.Struct({
  driver: ProviderDriverKind,
  path: Schema.String,
  status: Schema.Literals(["notShared", "current", "behind", "editedElsewhere"]),
  contents: Schema.NullOr(Schema.String),
  linkTarget: Schema.optional(Schema.String),
});
export type InstructionsTarget = typeof InstructionsTarget.Type;

export const LibraryInstructions = Schema.Struct({
  texts: Schema.Array(InstructionsText),
  targets: Schema.Array(InstructionsTarget),
});
export type LibraryInstructions = typeof LibraryInstructions.Type;

export const SkillSyncProblem = Schema.Struct({
  itemId: SkillItemId,
  name: Schema.String,
  state: Schema.Literals(["waiting", "conflict", "blocked", "failed"]),
  reason: Schema.optional(Schema.String),
});
export type SkillSyncProblem = typeof SkillSyncProblem.Type;

export const SkillSyncComputer = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  online: Schema.Boolean,
  lastSeenAt: Schema.NullOr(IsoDateTime),
  error: Schema.NullOr(Schema.String),
  problems: Schema.Array(SkillSyncProblem),
});
export type SkillSyncComputer = typeof SkillSyncComputer.Type;

export const SkillSyncConflict = Schema.Struct({
  id: TrimmedNonEmptyString,
  itemId: SkillItemId,
  kind: Schema.Literals(["skill", "instructions"]),
  name: Schema.String,
  environmentId: EnvironmentId,
  computer: Schema.String,
  at: IsoDateTime,
  homeRevisionId: Schema.NullOr(SkillRevisionId),
  theirRevisionId: SkillRevisionId,
  files: Schema.Array(Schema.String),
});
export type SkillSyncConflict = typeof SkillSyncConflict.Type;

export const SkillSyncState = Schema.Union([
  Schema.Struct({ role: Schema.Literal("off"), notice: Schema.NullOr(Schema.String) }),
  Schema.Struct({
    role: Schema.Literal("home"),
    computers: Schema.Array(SkillSyncComputer),
    conflicts: Schema.Array(SkillSyncConflict),
  }),
  Schema.Struct({
    role: Schema.Literal("computer"),
    home: Schema.Struct({ environmentId: EnvironmentId, label: Schema.String }),
    connection: Schema.Literals(["connecting", "online", "offline", "failed"]),
    error: Schema.NullOr(Schema.String),
    movedTo: Schema.NullOr(Schema.Struct({ environmentId: EnvironmentId, label: Schema.String })),
    lastSyncedAt: Schema.NullOr(IsoDateTime),
    problems: Schema.Array(SkillSyncProblem),
  }),
]);
export type SkillSyncState = typeof SkillSyncState.Type;

export const SkillsState = Schema.Struct({
  environmentId: EnvironmentId,
  computer: Schema.String,
  libraryFolder: Schema.String,
  skills: Schema.Array(LibrarySkill),
  deleted: Schema.Array(DeletedSkill),
  missing: Schema.Array(Schema.String),
  instructions: LibraryInstructions,
  sync: SkillSyncState,
});
export type SkillsState = typeof SkillsState.Type;

export const SkillsReadFileInput = Schema.Struct({
  subject: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("skill"), id: SkillId }),
    Schema.Struct({ kind: Schema.Literal("revision"), id: SkillRevisionId }),
  ]),
  path: SkillFilePath,
});
export type SkillsReadFileInput = typeof SkillsReadFileInput.Type;

export const SkillsReadFileResult = Schema.Struct({
  contents: Schema.NullOr(Schema.String),
  hash: Schema.String,
});
export type SkillsReadFileResult = typeof SkillsReadFileResult.Type;

export const SkillHistorySubject = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("skill"), id: SkillId }),
  Schema.Struct({ kind: Schema.Literal("instructions"), part: InstructionsPart }),
]);
export type SkillHistorySubject = typeof SkillHistorySubject.Type;

export const SkillRevision = Schema.Struct({
  id: SkillRevisionId,
  at: IsoDateTime,
  reason: Schema.Literals([
    "found",
    "created",
    "edited",
    "editedOutside",
    "installed",
    "updated",
    "renamed",
    "restored",
    "deleted",
    "synced",
    "replaced",
    "conflict",
  ]),
  name: Schema.String,
  hash: Schema.String,
  files: Schema.Array(Schema.String),
  changedFiles: Schema.Array(Schema.String),
});
export type SkillRevision = typeof SkillRevision.Type;

export const SkillsHistoryInput = Schema.Struct({ subject: SkillHistorySubject });
export type SkillsHistoryInput = typeof SkillsHistoryInput.Type;
export const SkillsHistoryResult = Schema.Struct({ revisions: Schema.Array(SkillRevision) });
export type SkillsHistoryResult = typeof SkillsHistoryResult.Type;

export const SkillUsage = Schema.Struct({
  name: Schema.String,
  uses: NonNegativeInt,
  usesLast30Days: NonNegativeInt,
  lastUsedAt: IsoDateTime,
});
export type SkillUsage = typeof SkillUsage.Type;
export const SkillsUsageResult = Schema.Struct({
  since: Schema.NullOr(IsoDateTime),
  skills: Schema.Array(SkillUsage),
});
export type SkillsUsageResult = typeof SkillsUsageResult.Type;

export const SkillsChangeInput = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("create"),
    name: SkillName,
    description: Schema.String.check(Schema.isMaxLength(1024)),
  }),
  Schema.Struct({ kind: Schema.Literal("rename"), id: SkillId, name: SkillName }),
  Schema.Struct({ kind: Schema.Literal("delete"), id: SkillId }),
  Schema.Struct({
    kind: Schema.Literal("writeFile"),
    id: SkillId,
    path: SkillFilePath,
    contents: Schema.String.check(Schema.isMaxLength(MAX_SKILL_TEXT_BYTES)),
    expectedHash: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("moveFile"),
    id: SkillId,
    path: SkillFilePath,
    to: SkillFilePath,
  }),
  Schema.Struct({ kind: Schema.Literal("deleteFile"), id: SkillId, path: SkillFilePath }),
  Schema.Struct({ kind: Schema.Literal("restore"), revisionId: SkillRevisionId }),
  Schema.Struct({ kind: Schema.Literal("keepOnlyCopy"), id: SkillId }),
  Schema.Struct({
    kind: Schema.Literal("writeInstructions"),
    part: InstructionsPart,
    contents: Schema.String.check(Schema.isMaxLength(MAX_SKILL_TEXT_BYTES)),
    expectedHash: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("shareInstructions"), driver: ProviderDriverKind }),
  Schema.Struct({ kind: Schema.Literal("unshareInstructions"), driver: ProviderDriverKind }),
  Schema.Struct({ kind: Schema.Literal("addToLibrary"), id: SkillId }),
  Schema.Struct({ kind: Schema.Literal("copyLinkIntoLibrary"), id: SkillId }),
  Schema.Struct({ kind: Schema.Literal("restoreMissing") }),
  Schema.Struct({ kind: Schema.Literal("acceptMissing") }),
  Schema.Struct({ kind: Schema.Literal("becomeHome") }),
  Schema.Struct({
    kind: Schema.Literal("join"),
    homeEnvironmentId: EnvironmentId,
    replace: Schema.Array(SkillItemId),
    shareInstructions: Schema.Array(ProviderDriverKind),
  }),
  Schema.Struct({ kind: Schema.Literal("leave") }),
  Schema.Struct({ kind: Schema.Literal("takeOverHome") }),
  Schema.Struct({ kind: Schema.Literal("forgetComputer"), environmentId: EnvironmentId }),
  Schema.Struct({ kind: Schema.Literal("replaceBlocked"), itemId: SkillItemId }),
  Schema.Struct({
    kind: Schema.Literal("resolveConflict"),
    conflictId: TrimmedNonEmptyString,
    choice: Schema.Literals(["home", "computer", "both"]),
  }),
  Schema.Struct({ kind: Schema.Literal("syncNow") }),
]);
export type SkillsChangeInput = typeof SkillsChangeInput.Type;

export const SkillsChangeResult = Schema.Struct({
  id: Schema.optional(SkillId),
  hash: Schema.optional(Schema.String),
});
export type SkillsChangeResult = typeof SkillsChangeResult.Type;

export const SkillsUpdateInput = Schema.Struct({
  id: SkillId,
  discardEdits: Schema.Boolean,
});
export type SkillsUpdateInput = typeof SkillsUpdateInput.Type;

export const SkillsJoinPreviewInput = Schema.Struct({ homeEnvironmentId: EnvironmentId });
export type SkillsJoinPreviewInput = typeof SkillsJoinPreviewInput.Type;

export const SkillsJoinPreviewItem = Schema.Struct({
  itemId: SkillItemId,
  name: Schema.String,
  scripts: Schema.Boolean,
  action: Schema.Literals(["add", "same", "replace"]),
  copies: Schema.Array(Schema.String),
});
export type SkillsJoinPreviewItem = typeof SkillsJoinPreviewItem.Type;

export const SkillsJoinPreviewResult = Schema.Struct({
  home: Schema.String,
  items: Schema.Array(SkillsJoinPreviewItem),
  onlyHere: Schema.Array(Schema.String),
  instructions: Schema.Array(InstructionsTarget),
});
export type SkillsJoinPreviewResult = typeof SkillsJoinPreviewResult.Type;

export const SKILL_SYNC_PROTOCOL = 1;
export const PEER_LINK_SKILLS_CHANGES_ROUTE = "/api/links/skills/changes";
export const PEER_LINK_SKILLS_CALL_ROUTE = "/api/links/skills/call";
export const MAX_SKILL_BUNDLE_BYTES = 4 * 1024 * 1024;
export const MAX_SKILL_BUNDLE_FILES = 500;

export const SkillBundleFile = Schema.Struct({
  path: SkillFilePath,
  contents: Schema.String,
  executable: Schema.Boolean,
  link: Schema.optionalKey(Schema.Literal(true)),
});
export type SkillBundleFile = typeof SkillBundleFile.Type;

export const SkillInstallSource = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  source: Schema.NullOr(Schema.String),
  fullDepth: Schema.Boolean,
  installedHash: Schema.String,
});
export type SkillInstallSource = typeof SkillInstallSource.Type;

export const SkillItemHead = Schema.Struct({
  id: SkillItemId,
  kind: Schema.Literals(["skill", "instructions"]),
  name: Schema.String,
  revision: NonNegativeInt,
  hash: Schema.String,
  deleted: Schema.Boolean,
  scripts: Schema.Boolean,
  source: Schema.NullOr(SkillInstallSource),
});
export type SkillItemHead = typeof SkillItemHead.Type;

const SkillLibraryHandover = Schema.Struct({
  libraryId: Schema.String,
  generation: NonNegativeInt,
  items: Schema.Array(SkillItemHead),
  computers: Schema.Array(Schema.Struct({ environmentId: EnvironmentId, label: Schema.String })),
});
export type SkillLibraryHandover = typeof SkillLibraryHandover.Type;

export const SkillSyncManifest = Schema.Struct({
  libraryId: Schema.String,
  label: Schema.String,
  generation: NonNegativeInt,
  items: Schema.Array(SkillItemHead),
  discard: Schema.Record(Schema.String, Schema.String),
  conflicts: Schema.Record(Schema.String, Schema.String),
});
export type SkillSyncManifest = typeof SkillSyncManifest.Type;

export const SkillRevisionBundle = Schema.Struct({
  revision: SkillRevision,
  subject: Schema.String,
  description: Schema.String,
  files: Schema.Array(SkillBundleFile),
});
export type SkillRevisionBundle = typeof SkillRevisionBundle.Type;

const SkillSyncCaller = {
  protocol: NonNegativeInt,
  environmentId: EnvironmentId,
  label: Schema.String,
};

export const SkillSyncCall = Schema.Union([
  Schema.Struct({
    ...SkillSyncCaller,
    call: Schema.Literal("manifest"),
    joining: Schema.Literals(["preview", "join", "joined"]),
  }),
  Schema.Struct({ ...SkillSyncCaller, call: Schema.Literal("item"), itemId: SkillItemId }),
  Schema.Struct({
    ...SkillSyncCaller,
    call: Schema.Literal("push"),
    item: SkillItemHead,
    baseRevision: NonNegativeInt,
    files: Schema.Array(SkillBundleFile),
  }),
  Schema.Struct({
    ...SkillSyncCaller,
    call: Schema.Literal("report"),
    problems: Schema.Array(SkillSyncProblem),
    applied: Schema.Record(Schema.String, NonNegativeInt),
    error: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ ...SkillSyncCaller, call: Schema.Literal("leave") }),
  Schema.Struct({ ...SkillSyncCaller, call: Schema.Literal("revisions") }),
  Schema.Struct({
    ...SkillSyncCaller,
    call: Schema.Literal("revision"),
    revisionId: SkillRevisionId,
  }),
  Schema.Struct({
    ...SkillSyncCaller,
    call: Schema.Literal("handover"),
    generation: NonNegativeInt,
  }),
]);
export type SkillSyncCall = typeof SkillSyncCall.Type;

export const SkillSyncAnswer = Schema.Union([
  Schema.Struct({ answer: Schema.Literal("manifest"), manifest: SkillSyncManifest }),
  Schema.Struct({
    answer: Schema.Literal("item"),
    item: SkillItemHead,
    files: Schema.Array(SkillBundleFile),
  }),
  Schema.Struct({ answer: Schema.Literal("accepted"), item: SkillItemHead }),
  Schema.Struct({ answer: Schema.Literal("conflict") }),
  Schema.Struct({ answer: Schema.Literal("done") }),
  Schema.Struct({ answer: Schema.Literal("revisions"), ids: Schema.Array(SkillRevisionId) }),
  Schema.Struct({ answer: Schema.Literal("revision"), revision: SkillRevisionBundle }),
  Schema.Struct({ answer: Schema.Literal("handover"), handover: SkillLibraryHandover }),
  Schema.Struct({
    answer: Schema.Literal("moved"),
    to: Schema.Struct({ environmentId: EnvironmentId, label: Schema.String }),
    handover: Schema.NullOr(SkillLibraryHandover),
  }),
  Schema.Struct({
    answer: Schema.Literal("refused"),
    reason: Schema.Literals([
      "notHome",
      "removed",
      "notJoined",
      "tooOld",
      "missing",
      "busy",
      "invalid",
      "io",
    ]),
    message: Schema.String,
  }),
]);
export type SkillSyncAnswer = typeof SkillSyncAnswer.Type;
