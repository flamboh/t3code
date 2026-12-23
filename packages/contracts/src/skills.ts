import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const SkillSource = TrimmedNonEmptyString.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((source: string) =>
    source.startsWith("-") ? "A source can't start with a dash." : true,
  ),
);
export type SkillSource = typeof SkillSource.Type;

export const InstalledSkillName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(255),
  Schema.makeFilter((name: string) =>
    name.startsWith("-") ? "A skill name can't start with a dash." : true,
  ),
);
export type InstalledSkillName = typeof InstalledSkillName.Type;

export const SkillFileEntry = Schema.Struct({
  path: Schema.String,
  size: NonNegativeInt,
  executable: Schema.Boolean,
  script: Schema.Boolean,
});
export type SkillFileEntry = typeof SkillFileEntry.Type;

export const SkillPreviewInput = Schema.Struct({ source: SkillSource });
export type SkillPreviewInput = typeof SkillPreviewInput.Type;

export const SkillPreviewItem = Schema.Struct({
  name: InstalledSkillName,
  folder: TrimmedNonEmptyString,
  description: Schema.String,
  files: Schema.Array(SkillFileEntry),
  filesTruncated: Schema.Boolean,
  scripts: Schema.Boolean,
  existing: Schema.optional(Schema.Literals(["same", "different"])),
});
export type SkillPreviewItem = typeof SkillPreviewItem.Type;

export const SkillPreviewResult = Schema.Struct({ skills: Schema.Array(SkillPreviewItem) });
export type SkillPreviewResult = typeof SkillPreviewResult.Type;

const MAX_SKILLS_PER_INSTALL = 200;

export const SkillInstallInput = Schema.Struct({
  source: SkillSource,
  skills: Schema.Array(InstalledSkillName).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_SKILLS_PER_INSTALL),
  ),
  replace: Schema.Array(InstalledSkillName).check(Schema.isMaxLength(MAX_SKILLS_PER_INSTALL)),
});
export type SkillInstallInput = typeof SkillInstallInput.Type;

export const SkillInstallOutcome = Schema.Struct({
  name: Schema.String,
  status: Schema.Literals(["installed", "skipped", "failed", "exists"]),
  error: Schema.optional(Schema.String),
});
export type SkillInstallOutcome = typeof SkillInstallOutcome.Type;

export const SkillInstallResult = Schema.Struct({ outcomes: Schema.Array(SkillInstallOutcome) });
export type SkillInstallResult = typeof SkillInstallResult.Type;

export class SkillLibraryError extends Schema.TaggedError<SkillLibraryError>()(
  "SkillLibraryError",
  {
    reason: Schema.Literals([
      "cliFailed",
      "noSkills",
      "notInstalled",
      "edited",
      "exists",
      "changed",
      "notFound",
      "invalid",
      "io",
      "sync",
      "offline",
      "notLinked",
    ]),
    message: Schema.String,
  },
) {}
