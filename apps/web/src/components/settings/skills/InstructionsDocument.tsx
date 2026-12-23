import {
  agentName,
  askAgentPrompt,
  composedInstructions,
  editText,
  instructionsText,
  itemConflicts,
  itemStatus,
  openText,
  partKey,
  partLabel,
  targetStatusText,
  textSaved,
} from "@t3tools/client-runtime/skill-library";
import type {
  EnvironmentId,
  InstructionsPart,
  InstructionsTarget,
  ProviderDriverKind,
  SkillsState,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button, InlineButton } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { ConfirmDialog, FileContents } from "./ConfirmDialog";
import {
  AgentIcon,
  AskAgent,
  DocumentFrame,
  MarkdownPreview,
  StatusLine,
  TextEditor,
} from "./DocumentParts";
import { ChangedElsewhere, type DocumentProps } from "./SkillDocument";
import { SkillConflict } from "./SkillConflict";
import { HistoryButton } from "./SkillHistory";
import {
  failureToast,
  type OpenLibrary,
  type SkillMachine,
  usePending,
  useSkillChange,
} from "./useSkillLibrary";

export const instructionsDraftKey = (library: OpenLibrary, value: InstructionsPart) =>
  `${library.environmentId}:${partKey(value)}`;

function TargetRow({
  machine,
  state,
  target,
}: {
  readonly machine: SkillMachine;
  readonly state: SkillsState;
  readonly target: InstructionsTarget;
}) {
  const gt = useGT();
  const m = useMessages();
  const change = useSkillChange();
  const { pending, busy, run } = usePending();
  const [confirming, setConfirming] = useState(false);
  const agent = agentName(target.driver);
  const { environmentId } = machine;
  const ready =
    composedInstructions(
      (value) => instructionsText(state.instructions.texts, value).contents,
      target.driver,
      environmentId,
    ) !== "";
  const send = async (kind: "shareInstructions" | "unshareInstructions") => {
    const outcome = await run(kind, () => change(environmentId, { kind, driver: target.driver }));
    setConfirming(false);
    if (!outcome.ok) {
      failureToast(gt`Could not change the file for ${{ agent }}`, outcome.message);
      return;
    }
    toastManager.add({
      type: "success",
      title:
        kind === "shareInstructions"
          ? gt`${{ agent }} now reads the shared text`
          : gt`${{ agent }} has its own file again`,
    });
  };
  const replace = () => {
    if (target.contents === null && target.linkTarget === undefined) void send("shareInstructions");
    else setConfirming(true);
  };
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
      <AgentIcon driver={target.driver} />
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm">{agent}</p>
        <p
          className={
            target.status === "editedElsewhere"
              ? "text-xs text-warning-foreground"
              : "text-xs text-muted-foreground"
          }
        >
          {m(targetStatusText(target))}
        </p>
        <p dir="ltr" className="truncate font-mono text-2xs text-muted-foreground">
          {target.path}
        </p>
      </div>
      {machine.canChange ? (
        <div className="flex items-center gap-1.5">
          {target.status === "current" ? null : (
            <Button size="xs" variant="outline" disabled={busy || !ready} onClick={replace}>
              {pending === "shareInstructions" ? <Spinner size="xs" /> : null}
              {target.status === "notShared" ? (
                <T>Use the shared text</T>
              ) : target.status === "behind" ? (
                <T>Bring up to date</T>
              ) : (
                <T>Replace with the shared text</T>
              )}
            </Button>
          )}
          {target.status === "notShared" ? null : (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => void send("unshareInstructions")}
            >
              {pending === "unshareInstructions" ? <Spinner size="xs" /> : null}
              <T>Stop sharing</T>
            </Button>
          )}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirming}
        title={gt`Give ${{ agent }} the shared text?`}
        description={
          <T>
            This replaces the file below. T3 Code keeps it, and Stop sharing brings back the file
            the agent had first.
          </T>
        }
        confirm={<T>Use the shared text</T>}
        pending={pending === "shareInstructions"}
        onConfirm={() => void send("shareInstructions")}
        onClose={() => setConfirming(false)}
      >
        <p dir="ltr" className="font-mono text-xs text-muted-foreground wrap-anywhere">
          {target.path}
        </p>
        {target.linkTarget === undefined ? null : (
          <p className="text-xs text-muted-foreground wrap-anywhere">
            {gt`This file is a link to ${{ path: target.linkTarget }}. The link goes away, that file stays.`}
          </p>
        )}
        {target.contents === null ? null : target.contents.trim() === "" ? (
          <p className="text-xs text-muted-foreground">
            <T>The file is empty.</T>
          </p>
        ) : (
          <FileContents>{target.contents}</FileContents>
        )}
      </ConfirmDialog>
    </li>
  );
}

function Targets({
  library,
  part,
}: {
  readonly library: OpenLibrary;
  readonly part: InstructionsPart;
}) {
  const inLibrary = new Set<EnvironmentId>([
    library.environmentId,
    ...(library.state.sync.role === "home"
      ? library.state.sync.computers.map((computer) => computer.environmentId)
      : []),
  ]);
  const groups = library.machines.flatMap((machine) => {
    const { state, environmentId, connected } = machine;
    if (!connected || state === null || !inLibrary.has(environmentId)) return [];
    if (part.kind === "computer" && part.environmentId !== environmentId) return [];
    const targets = state.instructions.targets.filter(
      (target) => part.kind !== "provider" || target.driver === part.driver,
    );
    return targets.length === 0 ? [] : [{ machine, state, targets }];
  });
  if (groups.length === 0) return null;
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">
          <T>Where it goes</T>
        </h3>
        <p className="text-xs text-muted-foreground">
          <T>Each agent reads its own file. Choose which ones get the shared text.</T>
        </p>
      </div>
      {groups.map(({ machine, state, targets }) => (
        <div key={machine.environmentId} className="space-y-1.5">
          {inLibrary.size > 1 ? (
            <h4 dir="auto" className="text-xs text-muted-foreground">
              {machine.label}
            </h4>
          ) : null}
          <ul className="divide-y divide-border/60 rounded-lg border border-border">
            {targets.map((target) => (
              <TargetRow key={target.driver} machine={machine} state={state} target={target} />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function ComposedPreview({
  library,
  part,
  value,
}: {
  readonly library: OpenLibrary;
  readonly part: InstructionsPart;
  readonly value: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { state, computers } = library;
  const drivers = state.instructions.targets.map((target) => target.driver);
  const [picked, setPicked] = useState<ProviderDriverKind | null>(null);
  const driver = part.kind === "provider" ? part.driver : (picked ?? drivers[0] ?? null);
  const computer = part.kind === "computer" ? part.environmentId : state.environmentId;
  const key = partKey(part);
  const shares = state.instructions.targets.some(
    (target) => target.driver === driver && target.status !== "notShared",
  );
  const text = composedInstructions(
    (entry) =>
      partKey(entry) === key ? value : instructionsText(state.instructions.texts, entry).contents,
    driver,
    computer,
  );
  const label = partLabel({ kind: "computer", environmentId: computer }, computers, m);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>
          {driver === null
            ? gt`What agents read on ${{ computer: label }}`
            : shares || computer !== state.environmentId
              ? gt`What ${{ agent: agentName(driver) }} reads on ${{ computer: label }}`
              : gt`What ${{ agent: agentName(driver) }} would read on ${{ computer: label }}`}
        </span>
        {part.kind === "provider" || driver === null || drivers.length < 2 ? null : (
          <div>
            <Select
              value={driver}
              onValueChange={(next) => {
                if (next) setPicked(next);
              }}
            >
              <SelectTrigger size="xs" aria-label={gt`Agent`}>
                <SelectValue>{agentName(driver)}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {drivers.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {agentName(entry)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
      </div>
      <MarkdownPreview text={text} />
    </div>
  );
}

export function InstructionsDocument({
  library,
  part,
  store,
  mode,
  onModeChange,
  onBack,
  onOpenShared,
}: DocumentProps & { readonly part: InstructionsPart; readonly onOpenShared: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const change = useSkillChange();
  const { pending, busy, run } = usePending();
  const [clash, setClash] = useState(false);
  const { environmentId, state, computers, canChange, locale } = library;
  const { texts, targets } = state.instructions;
  const key = instructionsDraftKey(library, part);
  const stored = texts.find((entry) => partKey(entry.part) === partKey(part));
  const saved = instructionsText(texts, part);
  const draft = store.drafts[key];
  const open = openText(draft, saved);
  const itemId = `instructions:${partKey(part).slice("instructions:".length)}`;
  const label = partLabel(part, computers, m);
  const status = itemStatus(state, itemId, locale, m);
  const write = (contents: string) =>
    store.write(key, (current) => editText(current, saved, contents));
  const save = async (hash: string | null) => {
    if (draft === undefined) return;
    const { contents } = draft;
    const outcome = await run("save", () =>
      change(environmentId, { kind: "writeInstructions", part, contents, expectedHash: hash }),
    );
    if (outcome.ok) {
      setClash(false);
      store.write(key, (current) =>
        textSaved(current, { contents, hash: outcome.value.hash ?? "", replacedHash: hash }),
      );
    } else if (outcome.reason === "changed") setClash(true);
    else failureToast(gt`Could not save the instructions`, outcome.message);
  };
  const starters =
    part.kind === "shared" && open.contents.trim() === "" && canChange
      ? targets.filter((target) => target.contents !== null && target.contents.trim() !== "")
      : [];

  return (
    <DocumentFrame
      status={
        saved.hash === null ? (
          <p className="text-muted-foreground">
            <T>Not written yet.</T>
          </p>
        ) : (
          <StatusLine library={library} status={status} />
        )
      }
      dirty={open.dirty}
      saving={pending === "save"}
      onSave={() => void save(open.hash)}
      onDiscard={() => {
        setClash(false);
        store.drop([key]);
      }}
      onBack={onBack}
      actions={
        <>
          {stored === undefined || saved.hash === null ? null : (
            <>
              <AskAgent
                library={library}
                title={gt`What should it do with these instructions?`}
                promptFor={(request) =>
                  askAgentPrompt({ state, request, skill: null, instructionsPath: stored.path })
                }
              />
              <HistoryButton
                library={library}
                subject={{ kind: "instructions", part }}
                now={{ kind: "text", text: saved.contents }}
                canRestore={canChange && !open.dirty}
              />
            </>
          )}
        </>
      }
    >
      {itemConflicts(state, itemId).map((conflict) => (
        <SkillConflict key={conflict.id} library={library} conflict={conflict} dirty={open.dirty} />
      ))}
      {clash && open.dirty ? (
        <ChangedElsewhere
          theirs={saved.contents}
          mine={open.contents}
          busy={busy}
          onKeepMine={() => void save(saved.hash)}
          onUseTheirs={() => {
            setClash(false);
            store.drop([key]);
          }}
        />
      ) : null}
      <header className="space-y-1.5">
        <h2 className="text-xl font-semibold wrap-anywhere">
          {part.kind === "shared" ? <T>Shared instructions</T> : gt`Only for ${{ name: label }}`}
        </h2>
        <p className="text-sm text-muted-foreground">
          {part.kind === "shared" ? (
            <T>One text for all your agents. They read it at the start of each thread.</T>
          ) : part.kind === "computer" ? (
            gt`Agents on ${{ computer: label }} read this after the shared text.`
          ) : (
            gt`${{ agent: label }} reads this after the shared text.`
          )}{" "}
          {part.kind === "shared" ? null : (
            <InlineButton onClick={onOpenShared}>
              <T>Open the shared text</T>
            </InlineButton>
          )}
        </p>
      </header>
      {starters.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p className="text-sm">
            <T>Start from a file you already have. You can edit it before you save.</T>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {starters.map((target) => (
              <Button
                key={target.driver}
                size="xs"
                variant="outline"
                onClick={() => write(target.contents ?? "")}
              >
                <AgentIcon driver={target.driver} />
                {agentName(target.driver)}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      <TextEditor
        label={gt`Instructions: ${{ name: label }}`}
        value={open.contents}
        markdown
        readOnly={!canChange}
        mode={mode}
        onModeChange={onModeChange}
        onChange={write}
        placeholder={
          part.kind === "shared"
            ? gt`How should agents work with you?`
            : gt`What is different for ${{ name: label }}?`
        }
        toolbar={
          <span dir="ltr" className="truncate text-xs text-muted-foreground">
            {stored?.path}
          </span>
        }
        preview={<ComposedPreview library={library} part={part} value={open.contents} />}
      />
      <Targets library={library} part={part} />
    </DocumentFrame>
  );
}
