import { itemLabel } from "@t3tools/client-runtime/skill-library";
import type { SkillSyncConflict } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { SideBySide } from "./SideBySide";
import {
  failureToast,
  type OpenLibrary,
  useAgo,
  usePending,
  useSkillChange,
} from "./useSkillLibrary";
import { FilePicker, useVersionText } from "./VersionText";

export function SkillConflict({
  library,
  conflict,
  dirty,
  onSettled,
}: {
  readonly library: OpenLibrary;
  readonly conflict: SkillSyncConflict;
  readonly dirty: boolean;
  readonly onSettled?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const ago = useAgo();
  const change = useSkillChange();
  const { pending, busy, run } = usePending();
  const [whole, setWhole] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const { environmentId, state, computers } = library;
  const home = state.computer;
  const other = conflict.computer;
  const name = itemLabel(conflict, computers, m);
  const file =
    picked !== null && conflict.files.includes(picked) ? picked : (conflict.files[0] ?? null);
  const ours = useVersionText(
    environmentId,
    conflict.homeRevisionId === null ? null : { kind: "revision", id: conflict.homeRevisionId },
    file,
  );
  const theirs = useVersionText(
    environmentId,
    { kind: "revision", id: conflict.theirRevisionId },
    file,
  );
  const deleted = conflict.homeRevisionId === null;
  const locked = dirty || busy || !library.canChange;
  const settle = async (choice: "home" | "computer" | "both") => {
    const outcome = await run(choice, () =>
      change(environmentId, { kind: "resolveConflict", conflictId: conflict.id, choice }),
    );
    if (!outcome.ok) {
      failureToast(gt`Could not settle this`, outcome.message);
      return;
    }
    toastManager.add({
      type: "success",
      title:
        choice === "both"
          ? gt`Kept both versions of ${{ name }}`
          : gt`${{ name }} now has the version from ${{ computer: choice === "home" ? home : other }}`,
    });
    onSettled?.();
  };
  const spin = (choice: string) => (pending === choice ? <Spinner size="xs" /> : null);

  return (
    <section
      aria-label={gt`Two versions`}
      className="@container/versions space-y-3 rounded-xl border border-warning/32 bg-warning-surface p-3"
    >
      <div className="flex items-start gap-2 text-sm">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0">
          <h3 className="font-medium text-warning-foreground">
            {deleted
              ? gt`${{ name }} was deleted on ${{ home }} and changed on ${{ other }}`
              : gt`${{ name }} was changed on ${{ home }} and on ${{ other }}`}
          </h3>
          <p className="text-xs text-muted-foreground">
            {dirty ? (
              <T>Save or discard your edits below, then pick a version.</T>
            ) : (
              <T>Pick the version every computer should have. Changed lines are marked.</T>
            )}
          </p>
        </div>
      </div>
      {conflict.files.length > 1 && file !== null ? (
        <div className="w-fit max-w-full">
          <FilePicker
            label={gt`Changed file`}
            files={conflict.files}
            value={file}
            onChange={setPicked}
          />
        </div>
      ) : null}
      <SideBySide
        whole={whole}
        left={{
          title: <bdi className="font-medium text-foreground">{home}</bdi>,
          version: ours,
          action: (
            <Button
              size="xs"
              variant="outline"
              disabled={locked}
              onClick={() => void settle("home")}
            >
              {spin("home")}
              {deleted ? <T>Leave it deleted</T> : gt`Keep ${{ computer: home }}'s`}
            </Button>
          ),
        }}
        right={{
          title: (
            <>
              <bdi className="font-medium text-foreground">{other}</bdi> · {ago(conflict.at)}
            </>
          ),
          version: theirs,
          action: (
            <Button
              size="xs"
              variant="outline"
              disabled={locked}
              onClick={() => void settle("computer")}
            >
              {spin("computer")}
              {gt`Use ${{ computer: other }}'s`}
            </Button>
          ),
        }}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {deleted ? null : (
          <>
            <Button
              size="xs"
              variant="outline"
              disabled={locked}
              onClick={() => void settle("both")}
            >
              {spin("both")}
              <T>Keep both</T>
            </Button>
            <p className="min-w-52 flex-1 text-xs text-muted-foreground">
              {conflict.kind === "skill"
                ? gt`The version from ${{ computer: other }} becomes a second skill.`
                : gt`The text from ${{ computer: other }} is added at the end.`}
            </p>
          </>
        )}
        <div className="ms-auto">
          <Button size="xs" variant="ghost-muted" onClick={() => setWhole(!whole)}>
            {whole ? <T>Show changes only</T> : <T>Show whole files</T>}
          </Button>
        </div>
      </div>
    </section>
  );
}
