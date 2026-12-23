import { diffTexts, revisionReasonText } from "@t3tools/client-runtime/skill-library";
import type { SkillHistorySubject, SkillId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { HistoryIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { DiffView } from "./DocumentParts";
import {
  failureToast,
  type OpenLibrary,
  useAgo,
  usePending,
  useSkillChange,
} from "./useSkillLibrary";
import { FilePicker, useVersionText, type VersionText, VersionNote } from "./VersionText";

export type HistoryNow =
  | {
      readonly kind: "skill";
      readonly id: SkillId;
      readonly hash: string;
      readonly files: ReadonlyArray<string>;
    }
  | { readonly kind: "text"; readonly text: string };

function HistoryBody({
  library,
  subject,
  now,
  canRestore,
  onClose,
}: {
  readonly library: OpenLibrary;
  readonly subject: SkillHistorySubject;
  readonly now: HistoryNow;
  readonly canRestore: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const ago = useAgo();
  const change = useSkillChange();
  const { busy, run } = usePending();
  const { environmentId } = library;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [pickedFile, setPickedFile] = useState<string | null>(null);
  const history = useEnvironmentQuery(
    serverEnvironment.skillHistory({ environmentId, input: { subject } }),
  );
  const revisions = history.data?.revisions ?? [];
  const isNow = (hash: string) => now.kind === "skill" && hash === now.hash;
  const revision =
    revisions.find((entry) => entry.id === pickedId) ??
    revisions.find((entry) => !isNow(entry.hash)) ??
    revisions[0];
  const files = Array.from(
    new Set([
      ...(revision?.changedFiles ?? []),
      ...(revision?.files ?? []),
      ...(now.kind === "skill" ? now.files : []),
    ]),
  );
  const file = pickedFile !== null && files.includes(pickedFile) ? pickedFile : (files[0] ?? null);
  const before = useVersionText(
    environmentId,
    revision !== undefined && file !== null && revision.files.includes(file)
      ? { kind: "revision", id: revision.id }
      : null,
    file,
  );
  const current = useVersionText(
    environmentId,
    now.kind === "skill" && file !== null && now.files.includes(file)
      ? { kind: "skill", id: now.id }
      : null,
    file,
  );
  const after: VersionText = now.kind === "text" ? { kind: "text", text: now.text } : current;
  const readable = (version: VersionText) =>
    version.kind === "text" ? version.text : version.kind === "missing" ? "" : null;
  const oldText = readable(before);
  const newText = readable(after);
  const restore = async () => {
    if (revision === undefined) return;
    const outcome = await run("restore", () =>
      change(environmentId, { kind: "restore", revisionId: revision.id }),
    );
    if (outcome.ok) onClose();
    else failureToast(gt`Could not restore this version`, outcome.message);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>History</T>
        </DialogTitle>
        <DialogDescription>
          <T>Pick a version to compare it with what you have now.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {history.error !== null ? (
          <p className="text-sm text-destructive-foreground">{history.error}</p>
        ) : history.data === null ? (
          <div className="flex justify-center p-6">
            <Spinner size="md" tone="muted" />
          </div>
        ) : revision === undefined ? (
          <p className="text-sm text-muted-foreground">
            <T>No versions kept yet.</T>
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
            <ol className="max-h-48 space-y-0.5 overflow-y-auto sm:max-h-96">
              {revisions.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-current={entry.id === revision.id ? "true" : undefined}
                    onClick={() => {
                      setPickedId(entry.id);
                      setPickedFile(null);
                    }}
                    className="w-full cursor-pointer rounded-md px-2 py-1.5 text-start text-sm outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current]:bg-accent"
                  >
                    <span className="block">{m(revisionReasonText(entry.reason))}</span>
                    <span className="block text-xs text-muted-foreground">
                      {isNow(entry.hash) ? <T>Same as now</T> : ago(entry.at)}
                    </span>
                    {entry.changedFiles.length > 0 ? (
                      <span dir="ltr" className="block truncate text-xs text-muted-foreground">
                        {entry.changedFiles.join(", ")}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ol>
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {file === null ? null : (
                  <div className="min-w-0">
                    <FilePicker
                      label={gt`File`}
                      files={files}
                      value={file}
                      onChange={setPickedFile}
                    />
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  <T>Minus: only in this version. Plus: only in the current one.</T>
                </p>
              </div>
              <div className="max-h-96 overflow-y-auto rounded-lg border border-border">
                {oldText === null ? (
                  <VersionNote version={before} />
                ) : newText === null ? (
                  <VersionNote version={after} />
                ) : (
                  <DiffView lines={diffTexts(oldText, newText)} />
                )}
              </div>
            </div>
          </div>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          <T context="button, closes the dialog">Close</T>
        </Button>
        {canRestore ? (
          <Button
            disabled={busy || revision === undefined || isNow(revision.hash)}
            onClick={() => void restore()}
          >
            {busy ? <Spinner size="sm" /> : null}
            <T>Restore this version</T>
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}

export function HistoryButton(props: {
  readonly library: OpenLibrary;
  readonly subject: SkillHistorySubject;
  readonly now: HistoryNow;
  readonly canRestore: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <HistoryIcon />
        <span className="sr-only @md/library:not-sr-only">
          <T>History</T>
        </span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-3xl">
          <HistoryBody {...props} onClose={() => setOpen(false)} />
        </DialogPopup>
      </Dialog>
    </>
  );
}
