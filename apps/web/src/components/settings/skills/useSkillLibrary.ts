import { useAtomValue } from "@effect/atom-react";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  type ComputerProblem,
  libraryComputers,
  type NamedComputer,
  type SkillEnvironment,
  skillCommandOutcome,
  type SkillLibraryChoice,
  type SkillUses,
  sumSkillUses,
  syncProblems,
} from "@t3tools/client-runtime/skill-library";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type EnvironmentMachineKind,
  resolveEnvironmentMachineKind,
  type SkillsChangeInput,
  type SkillsState,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { useEnvironments } from "~/state/environments";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentsWithScope } from "~/state/session";
import { skillStatesAtom, skillUsageAtom } from "~/state/skills";
import { useAtomCommand } from "~/state/use-atom-command";

export interface SkillMachine extends SkillEnvironment {
  readonly machine: EnvironmentMachineKind;
  readonly canChange: boolean;
}

export interface OpenLibrary {
  readonly environmentId: EnvironmentId;
  readonly state: SkillsState;
  readonly canChange: boolean;
  readonly computers: ReadonlyArray<NamedComputer>;
  readonly machines: ReadonlyArray<SkillMachine>;
  readonly problems: ReadonlyArray<ComputerProblem>;
  readonly uses: SkillUses | null;
  readonly locale: string;
}

export function useSkillMachines(): ReadonlyArray<SkillMachine> {
  const m = useMessages();
  const { environments } = useEnvironments();
  const supported = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities.skillSync !== undefined,
  );
  const ids = supported.map((environment) => environment.environmentId);
  const results = useAtomValue(skillStatesAtom(environmentIdsKey(ids)));
  const changeable = useEnvironmentsWithScope(supported, AuthProvidersManageScope);
  return environments.map((environment) => {
    const { environmentId, label, serverConfig, connection } = environment;
    const result = results[ids.indexOf(environmentId)];
    return {
      environmentId,
      label,
      connected: connection.phase === "connected" && serverConfig !== null,
      supported: ids.includes(environmentId),
      state: result === undefined ? null : AsyncResult.getOrElse(result, () => null),
      error: result?._tag === "Failure" ? formatEnvironmentQueryError(result.cause, m) : null,
      machine: resolveEnvironmentMachineKind(serverConfig),
      canChange: changeable.has(environmentId),
    };
  });
}

export function useOpenLibrary(
  choice: SkillLibraryChoice | null,
  machines: ReadonlyArray<SkillMachine>,
): OpenLibrary | null {
  const locale = useLocale();
  const ids = machines
    .filter((machine) => machine.connected && machine.supported)
    .map((machine) => machine.environmentId);
  const usage = useAtomValue(skillUsageAtom(environmentIdsKey(ids)));
  const machine = machines.find((entry) => entry.environmentId === choice?.environmentId);
  if (machine?.state == null) return null;
  const { state } = machine;
  return {
    environmentId: machine.environmentId,
    state,
    canChange: machine.canChange,
    computers: libraryComputers(state, machines),
    machines,
    problems: syncProblems(state),
    uses: sumSkillUses(usage.map((result) => AsyncResult.getOrElse(result, () => null))),
    locale,
  };
}

export function failureToast(title: string, description?: string) {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      ...(description === undefined ? {} : { description }),
    }),
  );
}

export function useSkillChange() {
  const m = useMessages();
  const change = useAtomCommand(serverEnvironment.changeSkills, { reportFailure: false });
  return async (environmentId: EnvironmentId, input: SkillsChangeInput) =>
    skillCommandOutcome(await change({ environmentId, input }), m);
}

export function usePending() {
  const [pending, setPending] = useState<string | null>(null);
  const run = async <A>(key: string, action: () => Promise<A>): Promise<A> => {
    setPending(key);
    const result = await action();
    setPending(null);
    return result;
  };
  return { pending, busy: pending !== null, run };
}

export function useAgo() {
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return (at: string) => formatRelativeTimeLabel(at, m, now);
}
