import {
  BotIcon,
  BrushCleaningIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileTextIcon,
  GitCompareIcon,
  PencilIcon,
  RotateCcwIcon,
  ScrollTextIcon,
  Undo2Icon,
  UserIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { Badge } from "../../../ui/badge";
import { Button, InlineButton } from "../../../ui/button";
import { Checkbox } from "../../../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../../ui/collapsible";
import { ScrollArea } from "../../../ui/scroll-area";
import { toastManager } from "../../../ui/toast";
import { ToggleGroup, ToggleGroupItem } from "../../../ui/toggle-group";
import { SettingsGroup } from "../../SettingsGroup";
import { SettingsSection } from "../../settingsLayout";
import { ChangesDocument } from "./ChangesDocument";
import { ChangesField, RepoSkills } from "./ChangesField";
import {
  applyUndo,
  canUndo,
  cleanupReason,
  computerName,
  countOf,
  deliverySentence,
  draftKey,
  hasScripts,
  instructionParts,
  joinNames,
  MAIN_FILE,
  needsCleanup,
  parseRepo,
  partContents,
  partName,
  savedContents,
  viewKey,
  viewName,
  type ChangesActions,
  type ChangesDraft,
  type ChangesView,
  type UndoStep,
} from "./ChangesModel";
import { ComputerIcon, ConflictChoice, VersionPair } from "./ChangesParts";
import {
  SAMPLE_REPO,
  sampleActions,
  useSampleLibrary,
  type SampleActivity,
  type SampleComputer,
  type SampleLibrary,
  type SampleSkill,
} from "./sampleLibrary";

type Author = "you" | "agent" | "computer";
type AuthorFilter = "all" | Author;

interface Outcome {
  readonly text: string;
  readonly steps: ReadonlyArray<UndoStep>;
}

const RECENT_LIMIT = 6;

const revealOnMount = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: "nearest" });

const notify = (title: string, description?: string, undo?: () => void) => {
  const id = toastManager.add({
    type: "success",
    title,
    ...(description ? { description } : {}),
    ...(undo
      ? {
          actionProps: {
            children: "Undo",
            onClick: () => {
              toastManager.close(id);
              undo();
            },
          },
        }
      : {}),
  });
};

const authorOf = (library: SampleLibrary, entry: SampleActivity): Author =>
  entry.by.startsWith("You")
    ? "you"
    : library.computers.some((computer) => computer.name === entry.by)
      ? "computer"
      : "agent";

const activityText = (library: SampleLibrary, entry: SampleActivity) => {
  const syncPrefix = "Turned on sync for ";
  const text = entry.text.startsWith(syncPrefix)
    ? `${syncPrefix}${computerName(library, entry.text.slice(syncPrefix.length))}`
    : entry.text;
  return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
};

function Decision({
  icon,
  title,
  detail,
  actions,
  children,
}: {
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly detail: ReactNode;
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex gap-3 px-3 py-3 sm:px-4 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground">
      {icon}
      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <div className="min-w-0 flex-1 basis-56">
            <h3 className="text-sm font-medium">{title}</h3>
            <p className="text-xs leading-normal text-pretty text-muted-foreground">{detail}</p>
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
        </div>
        {children}
      </div>
    </div>
  );
}

function JoinDecision({
  library,
  computer,
  actions,
  onLater,
}: {
  readonly library: SampleLibrary;
  readonly computer: SampleComputer;
  readonly actions: ChangesActions;
  readonly onLater: () => void;
}) {
  const scripted = library.skills.filter(hasScripts);
  return (
    <Decision
      icon={<ComputerIcon kind={computer.kind} />}
      title={`${computer.name} wants to join`}
      detail={`Adds ${countOf(library.skills.length, "skill")} and your instructions. ${
        scripted.length === 0
          ? "None contain scripts."
          : `${joinNames(scripted.map((skill) => skill.name))} ${scripted.length === 1 ? "contains" : "contain"} scripts that agents can run.`
      }`}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={onLater}>
            Not now
          </Button>
          <Button size="sm" variant="outline" onClick={() => actions.turnOn(computer)}>
            Turn on
          </Button>
        </>
      }
    >
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 transition-transform group-data-panel-open:rotate-90"
          />
          See what is added
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <ul className="grid gap-x-6 pt-1.5 text-xs sm:grid-cols-2">
            <li className="flex min-h-6 items-center">Instructions</li>
            {library.skills.map((skill) => (
              <li key={skill.id} className="flex min-h-6 items-center gap-2">
                <span className="truncate">{skill.name}</span>
                {hasScripts(skill) ? (
                  <Badge size="sm" variant="warning">
                    Has scripts
                  </Badge>
                ) : null}
              </li>
            ))}
          </ul>
        </CollapsiblePanel>
      </Collapsible>
    </Decision>
  );
}

function CleanupDecision({
  skills,
  actions,
  onLater,
}: {
  readonly skills: ReadonlyArray<SampleSkill>;
  readonly actions: ChangesActions;
  readonly onLater: () => void;
}) {
  const [checked, setChecked] = useState<ReadonlyArray<string>>([]);
  const selected = skills.filter((skill) => checked.includes(skill.id)).map((skill) => skill.id);
  return (
    <Decision
      icon={<BrushCleaningIcon aria-hidden />}
      title={`${countOf(skills.length, "skill")} to clean up`}
      detail="Unused in the last 30 days, or so long that they crowd out other context."
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={onLater}>
            Not now
          </Button>
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={selected.length === 0}
            onClick={() => actions.remove(selected)}
          >
            Delete selected
          </Button>
        </>
      }
    >
      <ul>
        {skills.map((skill) => (
          <li key={skill.id} className="flex min-h-7 items-center gap-2.5 text-sm">
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
              <Checkbox
                aria-label={skill.name}
                checked={checked.includes(skill.id)}
                onCheckedChange={(next) =>
                  setChecked(
                    next ? [...checked, skill.id] : checked.filter((id) => id !== skill.id),
                  )
                }
              />
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                <span>{skill.name}</span>
                <span className="text-xs text-muted-foreground">{cleanupReason(skill)}</span>
              </span>
            </label>
            <Button
              size="xs"
              variant="ghost-muted"
              aria-label={`Open ${skill.name}`}
              onClick={() => actions.open({ kind: "skill", id: skill.id })}
            >
              Open
            </Button>
          </li>
        ))}
      </ul>
    </Decision>
  );
}

function NeedsYou({
  library,
  drafts,
  later,
  outcome,
  onLater,
  onShowLater,
  actions,
}: {
  readonly library: SampleLibrary;
  readonly drafts: ReadonlyArray<ChangesDraft>;
  readonly later: ReadonlyArray<string>;
  readonly outcome: Outcome | null;
  readonly onLater: (key: string) => void;
  readonly onShowLater: () => void;
  readonly actions: ChangesActions;
}) {
  const cleanup = library.skills.filter(needsCleanup);
  const decisions: ReadonlyArray<{ readonly key: string; readonly node: ReactNode }> = [
    ...drafts.map((draft) => ({
      key: `draft:${draft.key}`,
      node: (
        <Decision
          icon={<PencilIcon aria-hidden />}
          title={`Unsaved edits in ${viewName(library, draft.view)}`}
          detail={`${draft.path} has edits that no computer has yet.`}
          actions={
            <>
              <Button size="sm" variant="ghost" onClick={() => actions.discardDraft(draft.key)}>
                Discard
              </Button>
              <Button size="sm" variant="ghost" onClick={() => actions.open(draft.view)}>
                Open
              </Button>
              <Button size="sm" variant="outline" onClick={() => actions.saveDraft(draft)}>
                Save
              </Button>
            </>
          }
        />
      ),
    })),
    ...library.skills.flatMap((skill) =>
      skill.conflict
        ? [
            {
              key: `conflict:${skill.id}`,
              node: (
                <Decision
                  icon={<GitCompareIcon aria-hidden />}
                  title={`${skill.name} was changed in two places`}
                  detail="Pick the version every computer should have."
                  actions={
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => actions.open({ kind: "skill", id: skill.id })}
                    >
                      Open {skill.name}
                    </Button>
                  }
                >
                  <ConflictChoice library={library} skill={skill} actions={actions} />
                </Decision>
              ),
            },
          ]
        : [],
    ),
    ...library.computers
      .filter((computer) => !computer.syncEnabled)
      .map((computer) => ({
        key: `join:${computer.id}`,
        node: (
          <JoinDecision
            library={library}
            computer={computer}
            actions={actions}
            onLater={() => onLater(`join:${computer.id}`)}
          />
        ),
      })),
    ...library.skills
      .filter((skill) => skill.updateAvailable)
      .map((skill) => ({
        key: `update:${skill.id}`,
        node: (
          <Decision
            icon={<DownloadIcon aria-hidden />}
            title={`${skill.name} has an update`}
            detail={`${skill.source} has a newer version. It replaces your copy on every synced computer.`}
            actions={
              <>
                <Button size="sm" variant="ghost" onClick={() => onLater(`update:${skill.id}`)}>
                  Not now
                </Button>
                <Button size="sm" variant="outline" onClick={() => actions.update(skill)}>
                  Update
                </Button>
              </>
            }
          />
        ),
      })),
    ...(cleanup.length > 0
      ? [
          {
            key: "cleanup",
            node: (
              <CleanupDecision
                skills={cleanup}
                actions={actions}
                onLater={() => onLater("cleanup")}
              />
            ),
          },
        ]
      : []),
  ];
  const shown = decisions.filter((decision) => !later.includes(decision.key));
  const hidden = decisions.length - shown.length;
  return (
    <SettingsSection
      title="Needs you"
      description={
        outcome ? (
          <span role="status">
            {outcome.text}{" "}
            {outcome.steps.length > 0 && outcome.steps.every((step) => canUndo(library, step)) ? (
              <InlineButton onClick={() => outcome.steps.forEach(applyUndo)}>Undo</InlineButton>
            ) : null}
          </span>
        ) : null
      }
      titleAction={
        shown.length > 0 ? (
          <Badge variant="secondary">
            <span className="tabular-nums">{shown.length}</span>
          </Badge>
        ) : null
      }
      headerAction={
        hidden > 0 ? (
          <Button size="xs" variant="ghost-muted" onClick={onShowLater}>
            Show {hidden} set aside
          </Button>
        ) : null
      }
    >
      {shown.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
          Nothing right now. New conflicts, computers and updates show up here.
        </p>
      ) : (
        shown.map((decision) => <div key={decision.key}>{decision.node}</div>)
      )}
    </SettingsSection>
  );
}

function AuthorIcon({
  library,
  entry,
}: {
  readonly library: SampleLibrary;
  readonly entry: SampleActivity;
}) {
  const computer = library.computers.find((candidate) => candidate.name === entry.by);
  if (computer) return <ComputerIcon kind={computer.kind} />;
  const Icon = authorOf(library, entry) === "you" ? UserIcon : BotIcon;
  return <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
}

function ChangeRow({
  library,
  entry,
  step,
  newestForSkill,
  actions,
}: {
  readonly library: SampleLibrary;
  readonly entry: SampleActivity;
  readonly step: UndoStep | undefined;
  readonly newestForSkill: boolean;
  readonly actions: ChangesActions;
}) {
  const skill = library.skills.find((candidate) => candidate.id === entry.skillId);
  const revision = skill?.history.find((candidate) => candidate.when === entry.when);
  const [who, place] = entry.by.split(", ");
  const undoable = step
    ? canUndo(library, step)
    : newestForSkill &&
      !skill?.conflict &&
      entry.text.startsWith("Edited") &&
      entry.when !== "just now";
  const edit = step?.kind === "file" || step?.kind === "instructions" ? step : null;
  const current = skill?.files.find((file) => file.path === MAIN_FILE)?.contents;
  const openView: ChangesView | null = skill
    ? { kind: "skill", id: skill.id }
    : step?.kind === "instructions"
      ? { kind: "instructions", part: step.part }
      : null;
  return (
    <Collapsible>
      <div className="flex items-center gap-1 pe-2 hover:bg-accent/30 sm:pe-3">
        <CollapsibleTrigger className="group flex min-w-0 flex-1 items-start gap-3 rounded-md px-3 py-2.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4">
          <span className="pt-0.5">
            <AuthorIcon library={library} entry={entry} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm wrap-anywhere">
              <span className="font-medium">{who}</span> {activityText(library, entry)}
            </span>
            <span className="block text-xs text-muted-foreground">
              {place ? `${place}, ` : ""}
              {entry.when}
              {skill && newestForSkill ? `. ${deliverySentence(library, skill)}` : ""}
            </span>
          </span>
          <ChevronRightIcon
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-muted-foreground/70 transition-transform group-data-panel-open:rotate-90"
          />
        </CollapsibleTrigger>
        {undoable ? (
          <Button size="xs" variant="ghost-muted" onClick={() => actions.undo(step)}>
            <Undo2Icon />
            Undo
          </Button>
        ) : null}
      </div>
      <CollapsiblePanel>
        <div className="space-y-2.5 ps-10 pe-3 pt-1 pb-3 sm:ps-11 sm:pe-4">
          {revision ? <p className="text-sm">{revision.summary}</p> : null}
          {edit ? (
            <VersionPair
              left={{ label: "Before", contents: edit.before }}
              right={{ label: "After", contents: edit.after }}
            />
          ) : skill?.conflict && newestForSkill ? (
            <p className="text-sm text-muted-foreground">Both versions are above, in Needs you.</p>
          ) : newestForSkill && current ? (
            <pre
              dir="ltr"
              className="max-h-44 overflow-y-auto rounded-lg border border-border/60 bg-background px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere"
            >
              {current.trimEnd()}
            </pre>
          ) : revision ? null : (
            <p className="text-sm text-muted-foreground">No file changes to show.</p>
          )}
          {openView ? (
            <Button size="sm" variant="outline" onClick={() => actions.open(openView)}>
              Open {viewName(library, openView)}
            </Button>
          ) : null}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function RecentChanges({
  library,
  steps,
  actions,
}: {
  readonly library: SampleLibrary;
  readonly steps: Readonly<Record<number, UndoStep>>;
  readonly actions: ChangesActions;
}) {
  const [filter, setFilter] = useState<AuthorFilter>("all");
  const [showAll, setShowAll] = useState(false);
  const rows = library.activity
    .map((entry, index) => ({
      entry,
      step: steps[library.activity.length - 1 - index],
      newestForSkill:
        entry.skillId !== null &&
        library.activity.findIndex((other) => other.skillId === entry.skillId) === index,
    }))
    .filter(({ entry }) => filter === "all" || authorOf(library, entry) === filter);
  const shown = showAll ? rows : rows.slice(0, RECENT_LIMIT);
  return (
    <SettingsSection
      title="Recent changes"
      headerAction={
        <ToggleGroup
          aria-label="Changed by"
          value={[filter]}
          onValueChange={(value: ReadonlyArray<string>) => {
            const next = value[0];
            if (next === "all" || next === "you" || next === "agent" || next === "computer") {
              setFilter(next);
            }
          }}
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          <ToggleGroupItem value="agent">Agents</ToggleGroupItem>
          <ToggleGroupItem value="you">You</ToggleGroupItem>
          <ToggleGroupItem value="computer">Computers</ToggleGroupItem>
        </ToggleGroup>
      }
    >
      {shown.map((row) => (
        <ChangeRow key={row.entry.id} library={library} actions={actions} {...row} />
      ))}
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">No changes yet.</p>
      ) : null}
      {rows.length > RECENT_LIMIT ? (
        <div className="px-2 py-1.5">
          <Button size="sm" variant="ghost-muted" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Show fewer" : `Show ${rows.length - RECENT_LIMIT} older`}
          </Button>
        </div>
      ) : null}
    </SettingsSection>
  );
}

function IndexRow({
  icon,
  name,
  detail,
  end,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly detail: string;
  readonly end?: string | undefined;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-9 w-full cursor-pointer items-center gap-2.5 px-3 text-start text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-8 sm:px-4 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
    >
      {icon}
      <span className="max-w-[60%] shrink-0 truncate">{name}</span>
      <span dir="auto" className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {detail}
      </span>
      {end ? (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{end}</span>
      ) : null}
    </button>
  );
}

function Everything({
  library,
  open,
  onOpenChange,
  actions,
}: {
  readonly library: SampleLibrary;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly actions: ChangesActions;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="group flex min-h-9 w-full items-center gap-2 rounded-md px-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4">
        <h2 className="text-base font-semibold">Everything</h2>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          Instructions, {countOf(library.skills.length, "skill")}
          {library.deleted.length > 0 ? `, ${library.deleted.length} deleted` : ""}
        </span>
        <ChevronRightIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="space-y-5 pt-2.5 pb-px">
          <div className="space-y-1.5">
            <h3 className="px-3 text-xs font-medium text-muted-foreground sm:px-4">Instructions</h3>
            <SettingsGroup divided={false} className="overflow-hidden py-1">
              {instructionParts(library).map((part) => {
                const view: ChangesView = { kind: "instructions", part };
                const firstLine = partContents(library.instructions, part)
                  .split("\n")
                  .find((line) => line.trim() !== "" && !line.startsWith("#"));
                return (
                  <IndexRow
                    key={viewKey(view)}
                    icon={<ScrollTextIcon aria-hidden />}
                    name={part.kind === "shared" ? "Every computer" : partName(library, part)}
                    detail={firstLine ?? "Nothing extra"}
                    end={part.kind === "provider" ? "Agent" : undefined}
                    onClick={() => actions.open(view)}
                  />
                );
              })}
            </SettingsGroup>
          </div>
          <div className="space-y-1.5">
            <h3 className="px-3 text-xs font-medium text-muted-foreground sm:px-4">Skills</h3>
            <SettingsGroup divided={false} className="overflow-hidden py-1">
              {library.skills
                .toSorted((a, b) => a.name.localeCompare(b.name))
                .map((skill) => (
                  <IndexRow
                    key={skill.id}
                    icon={<FileTextIcon aria-hidden />}
                    name={skill.name}
                    detail={skill.description}
                    end={
                      skill.conflict
                        ? "Two versions"
                        : skill.usesTotal === 0
                          ? "Never used"
                          : countOf(skill.usesTotal, "use")
                    }
                    onClick={() => actions.open({ kind: "skill", id: skill.id })}
                  />
                ))}
            </SettingsGroup>
          </div>
          {library.deleted.length > 0 ? (
            <div className="space-y-1.5">
              <h3 className="px-3 text-xs font-medium text-muted-foreground sm:px-4">
                Recently deleted
              </h3>
              <SettingsGroup>
                {library.deleted.map((skill, index) => {
                  const taken = library.skills.some((other) => other.id === skill.id);
                  return (
                    <div
                      key={`${skill.id}-${library.deleted.length - index}`}
                      className="flex min-h-10 items-center gap-2.5 px-3 text-sm sm:px-4"
                    >
                      <span className="shrink-0">{skill.name}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {taken ? "Another skill uses this name now" : skill.description}
                      </span>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={taken}
                        onClick={() => actions.restore(skill.id)}
                      >
                        <RotateCcwIcon />
                        Restore
                      </Button>
                    </div>
                  );
                })}
              </SettingsGroup>
            </div>
          ) : null}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function ChangesDirection() {
  const library = useSampleLibrary();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [chosenView, setView] = useState<ChangesView | null>(null);
  const [allDrafts, setDrafts] = useState<ReadonlyArray<ChangesDraft>>([]);
  const [steps, setSteps] = useState<Readonly<Record<number, UndoStep>>>({});
  const [later, setLater] = useState<ReadonlyArray<string>>([]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [everythingOpen, setEverythingOpen] = useState(false);

  const openSkill =
    chosenView?.kind === "skill"
      ? (library.skills.find((skill) => skill.id === chosenView.id) ?? null)
      : null;
  const view = chosenView?.kind === "skill" && openSkill === null ? null : chosenView;
  const drafts = allDrafts.filter((draft) => {
    const saved = savedContents(library, draft.view, draft.path);
    return saved !== undefined && saved !== draft.contents;
  });
  const repo = parseRepo(query.trim());
  const awakeNote = (skill: SampleSkill) =>
    library.computers.some(
      (computer) => computer.syncEnabled && !computer.online && skill.sync[computer.id],
    )
      ? "Computers that are awake have it. The rest get it when they wake."
      : "Every synced computer has it.";
  const dropDraft = (key: string) =>
    setDrafts((current) => current.filter((draft) => draft.key !== key));

  const report = (text: string, undoSteps: ReadonlyArray<UndoStep> = [], home?: boolean) => {
    const onHome = home ?? view === null;
    if (onHome) setOutcome({ text, steps: undoSteps });
    else {
      notify(
        text,
        undefined,
        undoSteps.length > 0 ? () => undoSteps.forEach(applyUndo) : undefined,
      );
    }
  };

  const actions: ChangesActions = {
    open: (next) => {
      setQuery("");
      setOutcome(null);
      setView(next);
    },
    goHome: () => setView(null),
    focusField: () => inputRef.current?.focus(),
    ask: (request) =>
      notify(view ? `Asked an agent about ${viewName(library, view)}` : "Asked an agent", request),
    create: (name) => {
      setSteps({ ...steps, [library.activity.length]: { kind: "remove", ids: [name] } });
      sampleActions.createSkill(name, "Say when an agent should use this.");
      setView({ kind: "skill", id: name });
    },
    install: (names) => {
      const replaced = names.filter((name) => library.skills.some((skill) => skill.id === name));
      for (const name of replaced) sampleActions.deleteSkill(name);
      if (replaced.length === 0) {
        setSteps({ ...steps, [library.activity.length]: { kind: "remove", ids: names } });
      }
      sampleActions.install(names);
      setQuery("");
      notify(
        `Installed ${joinNames(names)}`,
        "Computers that are awake have it. The rest get it when they wake.",
        replaced.length === 0 ? () => applyUndo({ kind: "remove", ids: names }) : undefined,
      );
    },
    settle: (skill, choice) => {
      if (!skill.conflict) return;
      const before = skill.files.find((file) => file.path === MAIN_FILE)?.contents ?? "";
      const other = computerName(library, skill.conflict.computerId);
      const undoSteps: ReadonlyArray<UndoStep> =
        choice === "both"
          ? [{ kind: "remove", ids: [`${skill.id}-2`] }]
          : choice === "theirs"
            ? [
                {
                  kind: "file",
                  id: skill.id,
                  path: MAIN_FILE,
                  before,
                  after: skill.conflict.theirs,
                },
              ]
            : [];
      const [undoStep] = undoSteps;
      if (undoStep) setSteps({ ...steps, [library.activity.length]: undoStep });
      sampleActions.resolveConflict(skill.id, choice);
      dropDraft(draftKey({ kind: "skill", id: skill.id }, MAIN_FILE));
      report(
        choice === "both"
          ? `Kept both. ${other}'s is now ${skill.id}-2.`
          : choice === "theirs"
            ? `${skill.name} now uses ${other}'s version. ${awakeNote(skill)}`
            : `Kept your version of ${skill.name}. ${awakeNote(skill)}`,
        undoSteps,
      );
    },
    turnOn: (computer) => {
      sampleActions.enableSync(computer.id);
      report(
        `${computer.name} is on. It has your instructions and ${countOf(library.skills.length, "skill")}.`,
      );
    },
    update: (skill) => {
      sampleActions.updateFromSource(skill.id);
      report(`Updated ${skill.name}. ${awakeNote(skill)}`);
    },
    remove: (ids) => {
      const first = library.activity.length;
      const undoSteps = ids.map((id): UndoStep => ({ kind: "restore", id }));
      setSteps({
        ...steps,
        ...Object.fromEntries(undoSteps.map((step, index) => [first + index, step])),
      });
      for (const id of ids) sampleActions.deleteSkill(id);
      if (view?.kind === "skill" && ids.includes(view.id)) setView(null);
      report(`Deleted ${joinNames(ids)}.`, undoSteps, true);
    },
    restore: (id) => {
      sampleActions.restoreSkill(id);
      notify(`Restored ${id}`);
    },
    undo: (step) => {
      if (!step) {
        toastManager.add({
          type: "info",
          title: "Nothing to go back to",
          description: "This sample does not keep older copies.",
        });
        return;
      }
      applyUndo(step);
      notify("Undone");
    },
    setDraft: (draft) =>
      setDrafts((current) => [...current.filter((other) => other.key !== draft.key), draft]),
    discardDraft: dropDraft,
    saveDraft: (draft) => {
      const before = savedContents(library, draft.view, draft.path) ?? "";
      const step: UndoStep =
        draft.view.kind === "skill"
          ? {
              kind: "file",
              id: draft.view.id,
              path: draft.path,
              before,
              after: draft.contents,
            }
          : { kind: "instructions", part: draft.view.part, before, after: draft.contents };
      setSteps({ ...steps, [library.activity.length]: step });
      if (draft.view.kind === "skill") {
        sampleActions.saveFile(draft.view.id, draft.path, draft.contents);
      } else {
        sampleActions.setInstructions(draft.view.part, draft.contents);
      }
      dropDraft(draft.key);
      notify(`Saved ${viewName(library, draft.view)}`, undefined, () => applyUndo(step));
    },
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="relative z-10 mx-auto w-full max-w-3xl shrink-0 px-4 pt-5 pb-3 sm:px-6">
        <ChangesField
          library={library}
          view={view}
          query={query}
          onQueryChange={setQuery}
          inputRef={inputRef}
          actions={actions}
        />
      </div>
      <div className="min-h-0 flex-1">
        <ScrollArea key={view ? viewKey(view) : "home"} focusRing={false}>
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 pt-2 pb-12 sm:px-6">
            {repo ? (
              <div key={repo} ref={revealOnMount} className="scroll-mt-2">
                <RepoSkills
                  library={library}
                  repo={repo}
                  onInstall={actions.install}
                  onUseSample={() => setQuery(SAMPLE_REPO)}
                />
              </div>
            ) : null}
            {view ? (
              <ChangesDocument
                library={library}
                view={view}
                skill={openSkill}
                drafts={drafts}
                actions={actions}
              />
            ) : (
              <>
                <NeedsYou
                  library={library}
                  drafts={drafts}
                  later={later}
                  outcome={outcome}
                  onLater={(key) => setLater([...later, key])}
                  onShowLater={() => setLater([])}
                  actions={actions}
                />
                <RecentChanges library={library} steps={steps} actions={actions} />
                <Everything
                  library={library}
                  open={everythingOpen}
                  onOpenChange={setEverythingOpen}
                  actions={actions}
                />
                <p className="px-3 text-xs text-muted-foreground sm:px-4">
                  Sample data.{" "}
                  <InlineButton
                    tone="muted"
                    onClick={() => {
                      sampleActions.reset();
                      setSteps({});
                      setDrafts([]);
                      setLater([]);
                      setOutcome(null);
                    }}
                  >
                    Start over
                  </InlineButton>
                </p>
              </>
            )}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}
