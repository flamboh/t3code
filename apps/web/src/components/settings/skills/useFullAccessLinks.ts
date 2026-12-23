import { useAtomValue } from "@effect/atom-react";
import { linkBatchFailureLabel, linkWithMintedCode } from "@t3tools/client-runtime/link-batch";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthAccessWriteScope, type EnvironmentId } from "@t3tools/contracts";
import * as Result from "effect/Result";
import { useGT, useMessages } from "gt-react";

import { environmentIdsKey } from "~/state/environmentAtomList";
import { peerLinkEnvironment, peerLinkListsAtom, useLinkableMachines } from "~/state/peerLinks";
import { mintPairingCodeOn } from "~/state/peerPairingCode";
import { useEnvironmentsWithScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

export function useFullAccessLinks(
  sources: readonly [EnvironmentId, ...ReadonlyArray<EnvironmentId>],
  targetId: EnvironmentId,
) {
  const gt = useGT();
  const m = useMessages();
  const lists = useAtomValue(peerLinkListsAtom(environmentIdsKey(sources)));
  const target = useLinkableMachines(sources[0], true).find(
    (machine) => machine.environmentId === targetId,
  );
  const writable = useEnvironmentsWithScope(
    [targetId, ...sources].map((environmentId) => ({ environmentId })),
    AuthAccessWriteScope,
  );
  const link = useAtomCommand(peerLinkEnvironment.link, {
    reportFailure: false,
    reportDefect: false,
  });
  const unlinked = sources.filter((_, index) => {
    const list = lists[index];
    return !(
      list?._tag === "Success" &&
      list.value.links.some(
        (entry) =>
          entry.environmentId === targetId &&
          entry.access === "full-access" &&
          entry.status !== "expired",
      )
    );
  });
  const linkFrom = async (source: EnvironmentId): Promise<string | null> => {
    if (target === undefined || !target.connected) {
      return gt`Connect this app to the other computer first, then try again.`;
    }
    if (!writable.has(targetId) || !writable.has(source)) {
      return gt`This connection may not link these computers. Link them with full access under Settings, Connections.`;
    }
    if (target.urls.length === 0) {
      return gt`No address is known that reaches ${{ computer: target.label }} from another computer. Turn on network access or T3 Connect there first.`;
    }
    const outcome = await linkWithMintedCode({
      machine: target,
      access: "full-access",
      mint: mintPairingCodeOn,
      link: async (input) => {
        const linked = await link({ environmentId: source, input });
        return linked._tag === "Success"
          ? Result.succeed(linked.value)
          : Result.fail(squashAtomCommandFailure(linked));
      },
    });
    return outcome.kind === "linked"
      ? null
      : (outcome.detail ?? linkBatchFailureLabel(outcome.failure, m));
  };
  return { loading: lists.some((list) => list._tag === "Initial"), unlinked, linkFrom };
}
