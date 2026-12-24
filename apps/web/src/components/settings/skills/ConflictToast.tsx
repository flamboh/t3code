import type { ConflictNotice } from "@t3tools/client-runtime/skill-library";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { failureToast, useSkillChange } from "./useSkillLibrary";

export function ConflictToast({
  environmentId,
  notice,
}: {
  readonly environmentId: EnvironmentId;
  readonly notice: ConflictNotice;
}) {
  const gt = useGT();
  const change = useSkillChange();
  const dismiss = () =>
    void change(environmentId, { kind: "dismissConflicts", conflictIds: notice.conflictIds });
  const restoreOther = async (other: NonNullable<ConflictNotice["useOther"]>) => {
    const outcome = await change(environmentId, { kind: "restore", revisionId: other.revisionId });
    if (outcome.ok) toastManager.add({ type: "success", title: other.done });
    else failureToast(gt`Could not restore this version`, outcome.message);
  };
  const show = useEffectEvent(() => {
    const { title, description, useOther: other } = notice;
    let answered = false;
    const id = toastManager.add({
      ...stackedThreadToast({
        type: "info",
        actionVariant: "outline",
        title,
        description,
        ...(other === null
          ? {}
          : {
              actionProps: {
                children: other.label,
                onClick: () => {
                  answered = true;
                  toastManager.close(id);
                  void restoreOther(other);
                },
              },
            }),
      }),
      timeout: 0,
      onClose: () => {
        if (!answered) dismiss();
      },
    });
    return () => {
      answered = true;
      toastManager.close(id);
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows the toast while the Skills page is open and closes it on leaving
  useEffect(() => show(), []);
  return null;
}
