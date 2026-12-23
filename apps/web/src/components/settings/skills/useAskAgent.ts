import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useScratchProject } from "~/hooks/useScratchProject";
import { failureToast } from "./useSkillLibrary";

export function useAskAgent(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const { scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const handleNewThread = useNewThreadHandler();
  return {
    available: scratchWorkspaceRootFor(environmentId) !== null,
    ask: async (prompt: string) => {
      const title = gt`Could not start a thread`;
      const project = await openScratchProject(environmentId, title);
      if (project === null) return;
      await handleNewThread(scopeProjectRef(project.environmentId, project.id), { prompt }).catch(
        (error: unknown) => failureToast(title, thrownErrorMessage(error, m) ?? undefined),
      );
    },
  };
}
