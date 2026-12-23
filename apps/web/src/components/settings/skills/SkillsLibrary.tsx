import {
  missingSkillsText,
  orphanConflicts,
  skillKey,
  skillLibraries,
  type TextDraft,
} from "@t3tools/client-runtime/skill-library";
import type { DeletedSkill, EnvironmentId, InstructionsPart } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "~/components/ui/empty";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { ComputersView } from "./ComputersView";
import type { EditorMode } from "./DocumentParts";
import { InstructionsDocument } from "./InstructionsDocument";
import { SkillConflict } from "./SkillConflict";
import { type AddDialog, AddSkillDialogs } from "./SkillDialogs";
import { type DraftStore, SkillDocument } from "./SkillDocument";
import { type OpenItem, SkillsList } from "./SkillsList";
import {
  failureToast,
  type OpenLibrary,
  type SkillMachine,
  usePending,
  useOpenLibrary,
  useSkillChange,
  useSkillMachines,
} from "./useSkillLibrary";

const SHARED: InstructionsPart = { kind: "shared" };

function useDraftStore(): DraftStore {
  const [drafts, setDrafts] = useState<Readonly<Record<string, TextDraft>>>({});
  return {
    drafts,
    write: (key, next) => setDrafts((current) => ({ ...current, [key]: next(current[key]) })),
    drop: (keys) =>
      setDrafts((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => !keys.includes(key))),
      ),
    move: (from, to) =>
      setDrafts((current) =>
        Object.fromEntries(
          Object.entries(current).map(([key, draft]) => [key === from ? to : key, draft]),
        ),
      ),
  };
}

function deletedNow(environmentId: EnvironmentId, name: string): DeletedSkill | undefined {
  const state = AsyncResult.getOrElse(
    appAtomRegistry.get(serverEnvironment.skills({ environmentId, input: {} })),
    () => null,
  );
  return state?.deleted.find((entry) => entry.name === name && entry.replacedAt === undefined);
}

function MissingBanner({
  library,
  machine,
}: {
  readonly library: OpenLibrary;
  readonly machine: SkillMachine;
}) {
  const gt = useGT();
  const m = useMessages();
  const change = useSkillChange();
  const { pending, busy, run } = usePending();
  const { state, environmentId, canChange, label } = machine;
  if (state === null || state.missing.length === 0) return null;
  const answer = async (kind: "restoreMissing" | "acceptMissing") => {
    const outcome = await run(kind, () => change(environmentId, { kind }));
    if (!outcome.ok) failureToast(gt`That did not work`, outcome.message);
  };
  return (
    <div className="shrink-0 border-b border-border/60 p-3">
      <Alert variant="warning">
        <TriangleAlertIcon aria-hidden />
        <AlertTitle>{m(missingSkillsText(state.missing.length, state.libraryFolder))}</AlertTitle>
        <AlertDescription>
          <p>
            {environmentId === library.environmentId ? null : <>{label}. </>}
            <T>Nothing is deleted on other computers until you answer.</T>
          </p>
          <p dir="ltr" className="line-clamp-2 text-start wrap-anywhere">
            {state.missing.join(", ")}
          </p>
        </AlertDescription>
        {canChange ? (
          <AlertAction>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void answer("restoreMissing")}
            >
              {pending === "restoreMissing" ? <Spinner size="xs" /> : null}
              <T>Put them back</T>
            </Button>
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() => void answer("acceptMissing")}
            >
              {pending === "acceptMissing" ? <Spinner size="xs" /> : null}
              <T>I deleted them</T>
            </Button>
          </AlertAction>
        ) : null}
      </Alert>
    </div>
  );
}

function LibraryPicker({
  choices,
  value,
  onChange,
}: {
  readonly choices: ReturnType<typeof skillLibraries>["choices"];
  readonly value: EnvironmentId;
  readonly onChange: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const current = choices.find((choice) => choice.environmentId === value);
  return (
    <div className="px-3 pt-3">
      <Select
        value={value}
        onValueChange={(next) => {
          if (next) onChange(next);
        }}
      >
        <SelectTrigger size="sm" aria-label={gt`Library`}>
          <SelectValue>{gt`Library on ${{ computer: current?.name ?? "" }}`}</SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {choices.map((choice) => (
            <SelectItem key={choice.environmentId} value={choice.environmentId}>
              {gt`Library on ${{ computer: choice.name }}`}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

export function SkillsLibrary() {
  const gt = useGT();
  const machines = useSkillMachines();
  const primaryId = usePrimaryEnvironmentId();
  const { choices, loading } = skillLibraries(machines, primaryId);
  const [pickedId, setPickedId] = useState<EnvironmentId | null>(null);
  const choice = choices.find((entry) => entry.environmentId === pickedId) ?? choices[0] ?? null;
  const library = useOpenLibrary(choice, machines);
  const store = useDraftStore();
  const change = useSkillChange();
  const [open, setOpen] = useState<OpenItem | null>(null);
  const [showDocument, setShowDocument] = useState(false);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<EditorMode>("edit");
  const [dialog, setDialog] = useState<AddDialog>(null);

  if (library === null) {
    const failed = machines.find((machine) => machine.error !== null);
    return (
      <Empty>
        {loading ? (
          <Spinner size="lg" tone="muted" />
        ) : (
          <EmptyHeader>
            <EmptyTitle>
              <T>Can't show your skills</T>
            </EmptyTitle>
            <EmptyDescription>
              {failed?.error ??
                (machines.some((machine) => machine.connected) ? (
                  <T>Update T3 Code on your computer to manage skills here.</T>
                ) : (
                  <T>Connect to a computer to see its skills.</T>
                ))}
            </EmptyDescription>
          </EmptyHeader>
        )}
      </Empty>
    );
  }

  const { environmentId, state } = library;
  const openItem = (item: OpenItem) => {
    setOpen(item);
    setShowDocument(true);
  };
  const openSkill = (id: string) => openItem({ kind: "skill", key: id });
  const back = () => setShowDocument(false);
  const ownSkills = state.skills.filter((skill) => skill.itemId !== null);
  const shown: OpenItem | null =
    open ?? (ownSkills[0] === undefined ? null : { kind: "skill", key: skillKey(ownSkills[0]) });
  const skill =
    shown?.kind === "skill"
      ? state.skills.find((entry) => skillKey(entry) === shown.key || entry.id === shown.key)
      : undefined;
  const conflict =
    shown?.kind === "conflict"
      ? orphanConflicts(state).find((entry) => entry.id === shown.id)
      : undefined;
  const openByItem = (itemId: string) => {
    const text = state.instructions.texts.find((entry) => entry.itemId === itemId);
    const lost = orphanConflicts(state).find((entry) => entry.itemId === itemId);
    if (text !== undefined) openItem({ kind: "instructions", part: text.part });
    else if (lost !== undefined) openItem({ kind: "conflict", id: lost.id });
    else openSkill(itemId);
  };
  const deleted = (name: string) => {
    setOpen(null);
    setShowDocument(false);
    const toastId = toastManager.add({
      type: "success",
      title: gt`Deleted ${{ skill: name }}`,
      description: gt`It stays in Recently deleted.`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(toastId);
          const entry = deletedNow(environmentId, name);
          if (entry === undefined) return;
          void change(environmentId, { kind: "restore", revisionId: entry.revisionId }).then(
            (outcome) => {
              if (!outcome.ok)
                failureToast(gt`Could not restore ${{ skill: name }}`, outcome.message);
              else if (outcome.value.id !== undefined) openSkill(outcome.value.id);
            },
          );
        },
      },
    });
  };
  const members = new Set<EnvironmentId>([
    environmentId,
    ...(state.sync.role === "home"
      ? state.sync.computers.map((computer) => computer.environmentId)
      : []),
  ]);
  const documentProps = { library, store, mode, onModeChange: setMode, onBack: back };

  return (
    <div className="@container/library flex min-h-0 min-w-0 flex-1 flex-col">
      {machines
        .filter((machine) => machine.connected && members.has(machine.environmentId))
        .map((machine) => (
          <MissingBanner key={machine.environmentId} library={library} machine={machine} />
        ))}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          className={cn(
            "min-h-0 w-full shrink-0 flex-col border-border/60 @2xl/library:flex @2xl/library:w-72 @2xl/library:border-e",
            showDocument ? "hidden" : "flex",
          )}
        >
          <SkillsList
            library={library}
            store={store}
            open={shown}
            picker={
              choices.length > 1 ? (
                <LibraryPicker
                  choices={choices}
                  value={environmentId}
                  onChange={(next) => {
                    setPickedId(next);
                    setOpen(null);
                    setShowDocument(false);
                  }}
                />
              ) : null
            }
            onOpen={openItem}
            onOpenSkill={openSkill}
            onAdd={setDialog}
            query={query}
            onQueryChange={setQuery}
          />
        </div>
        <main
          aria-label={gt`Open item`}
          className={cn(
            "min-h-0 min-w-0 flex-1 @2xl/library:flex",
            showDocument ? "flex" : "hidden",
          )}
        >
          {skill !== undefined ? (
            <SkillDocument
              key={`${environmentId}:${skillKey(skill)}`}
              {...documentProps}
              skill={skill}
              onOpenSkill={openSkill}
              onDeleted={() => deleted(skill.name)}
            />
          ) : shown?.kind === "instructions" ? (
            <InstructionsDocument
              key={`${environmentId}:${JSON.stringify(shown.part)}`}
              {...documentProps}
              part={shown.part}
              onOpenShared={() => openItem({ kind: "instructions", part: SHARED })}
            />
          ) : shown?.kind === "computers" ? (
            <ComputersView library={library} onOpenItem={openByItem} onBack={back} />
          ) : (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="px-3 pt-2 @2xl/library:hidden">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt`Back to the list`}
                  onClick={back}
                >
                  <ChevronLeftIcon className="rtl:-scale-x-100" />
                </Button>
              </div>
              {conflict !== undefined ? (
                <div className="mx-auto w-full max-w-3xl overflow-y-auto px-4 py-5">
                  <SkillConflict
                    library={library}
                    conflict={conflict}
                    dirty={false}
                    onSettled={() => {
                      setOpen(null);
                      setShowDocument(false);
                    }}
                  />
                </div>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>
                      <T>Your skills and instructions</T>
                    </EmptyTitle>
                    <EmptyDescription>
                      <T>
                        Skills are steps your agents follow for a task. Pick one from the list, or
                        add one.
                      </T>
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
            </div>
          )}
        </main>
      </div>
      <AddSkillDialogs
        open={dialog}
        library={library}
        onClose={() => setDialog(null)}
        onCreated={(id) => {
          setDialog(null);
          setQuery("");
          setMode("edit");
          if (id !== undefined) openSkill(id);
        }}
        onInstalled={(names) => {
          setQuery("");
          toastManager.add({
            type: "success",
            title: gt`Added from the repo: ${{ skills: names.join(", ") }}`,
          });
        }}
      />
    </div>
  );
}
