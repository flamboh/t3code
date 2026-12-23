import { skillErrorReason } from "@t3tools/client-runtime/skill-library";
import type { EnvironmentId, SkillsReadFileInput } from "@t3tools/contracts";
import { T } from "gt-react";
import type { ReactNode } from "react";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";

export type VersionText =
  | { readonly kind: "loading" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "unshown" }
  | { readonly kind: "failed"; readonly message: string };

export function useVersionText(
  environmentId: EnvironmentId,
  subject: SkillsReadFileInput["subject"] | null,
  path: string | null,
): VersionText {
  const file = useEnvironmentQuery(
    subject === null || path === null
      ? null
      : serverEnvironment.skillFile({ environmentId, input: { subject, path } }),
  );
  if (subject === null || path === null) return { kind: "missing" };
  if (skillErrorReason(file.failure) === "notFound") {
    return { kind: "missing" };
  }
  if (file.data === null) {
    return file.error === null ? { kind: "loading" } : { kind: "failed", message: file.error };
  }
  return file.data.contents === null
    ? { kind: "unshown" }
    : { kind: "text", text: file.data.contents };
}

export function VersionNote({ version }: { readonly version: VersionText }) {
  if (version.kind === "loading") {
    return (
      <div className="flex justify-center p-4">
        <Spinner size="md" tone="muted" />
      </div>
    );
  }
  const note: ReactNode =
    version.kind === "failed" ? (
      version.message
    ) : version.kind === "unshown" ? (
      <T>This file is too large or not text, so it can't be shown.</T>
    ) : (
      <T>This version has no such file.</T>
    );
  return <p className="p-3 text-sm text-muted-foreground wrap-anywhere">{note}</p>;
}

export function FilePicker({
  label,
  files,
  value,
  onChange,
}: {
  readonly label: string;
  readonly files: ReadonlyArray<string>;
  readonly value: string;
  readonly onChange: (path: string) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
    >
      <SelectTrigger size="xs" aria-label={label}>
        <SelectValue>
          <span dir="ltr">{value}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false} matchTriggerWidth={false}>
        {files.map((file) => (
          <SelectItem key={file} value={file}>
            <span dir="ltr">{file}</span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
