import {
  ArrowLeftIcon,
  BotIcon,
  ChevronDownIcon,
  HistoryIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { useState, type KeyboardEvent } from "react";

import ChatMarkdown from "../../../ChatMarkdown";
import { Badge } from "../../../ui/badge";
import { Button } from "../../../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../../ui/collapsible";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../../../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../../../ui/popover";
import { ToggleGroup, ToggleGroupItem } from "../../../ui/toggle-group";
import {
  computerSentence,
  deliverySentence,
  draftKey,
  INSTRUCTIONS_FILE,
  instructionParts,
  instructionsReach,
  MAIN_FILE,
  partContents,
  partName,
  viewKey,
  type ChangesActions,
  type ChangesDraft,
  type ChangesView,
  type InstructionsPart,
} from "./ChangesModel";
import { ComputerIcon, ConflictChoice } from "./ChangesParts";
import type { SampleComputer, SampleLibrary, SampleSkill } from "./sampleLibrary";

const focusHeading = (heading: HTMLHeadingElement | null) =>
  heading?.focus({ preventScroll: true });

const partReach = (library: SampleLibrary, part: InstructionsPart) =>
  library.computers.filter((computer) =>
    part.kind === "shared"
      ? true
      : part.kind === "computer"
        ? computer.id === part.id
        : computer.providers.includes(part.name),
  );

const partExplanation = (library: SampleLibrary, part: InstructionsPart) =>
  part.kind === "shared"
    ? "Every agent on every synced computer reads this first."
    : part.kind === "computer"
      ? `Agents on ${partName(library, part)} read this after the shared instructions.`
      : `Only ${part.name} reads this, on every synced computer that has it.`;

function Reach({
  summary,
  rows,
}: {
  readonly summary: string;
  readonly rows: ReadonlyArray<{ readonly computer: SampleComputer; readonly text: string }>;
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex max-w-full items-center gap-1.5 rounded-sm text-start text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <span>{summary}</span>
        <ChevronDownIcon
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="mt-2 divide-y divide-border/50 rounded-lg border border-border/60">
          {rows.map(({ computer, text }) => (
            <li key={computer.id} className="flex items-center gap-2.5 px-3 py-2 text-sm">
              <ComputerIcon kind={computer.kind} />
              <span className="shrink-0">{computer.name}</span>
              <span className="min-w-0 flex-1 text-end text-xs text-muted-foreground">{text}</span>
            </li>
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function InstructionsSwitcher({
  library,
  part,
  actions,
}: {
  readonly library: SampleLibrary;
  readonly part: InstructionsPart;
  readonly actions: ChangesActions;
}) {
  const parts = instructionParts(library).map((option) => ({
    part: option,
    key: viewKey({ kind: "instructions", part: option }),
    label: option.kind === "shared" ? "Every computer" : partName(library, option),
    empty: partContents(library.instructions, option).trim() === "",
  }));
  const groups = [
    { label: "Shared", options: parts.filter((option) => option.part.kind === "shared") },
    { label: "One computer", options: parts.filter((option) => option.part.kind === "computer") },
    { label: "One agent", options: parts.filter((option) => option.part.kind === "provider") },
  ];
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" variant="ghost" />}>
        {part.kind === "shared" ? "Every computer" : partName(library, part)}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup
          value={viewKey({ kind: "instructions", part })}
          onValueChange={(value: string) => {
            const next = parts.find((option) => option.key === value);
            if (next) actions.open({ kind: "instructions", part: next.part });
          }}
        >
          {groups.map((group) => (
            <MenuGroup key={group.label}>
              <MenuGroupLabel>{group.label}</MenuGroupLabel>
              {group.options.map((option) => (
                <MenuRadioItem key={option.key} value={option.key} closeOnClick>
                  <span className="flex items-center justify-between gap-6">
                    {option.label}
                    {option.empty ? (
                      <span className="text-xs text-muted-foreground">Empty</span>
                    ) : null}
                  </span>
                </MenuRadioItem>
              ))}
            </MenuGroup>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function HistoryButton({
  revisions,
}: {
  readonly revisions: ReadonlyArray<{ id: string; when: string; by: string; summary: string }>;
}) {
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="ghost" />}>
        <HistoryIcon />
        History
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" padding="compact">
        {revisions.length === 0 ? (
          <p className="py-1 text-sm text-muted-foreground">No changes yet.</p>
        ) : (
          <ol className="max-h-72 space-y-2.5 overflow-y-auto py-1">
            {revisions.map((revision) => (
              <li key={revision.id} className="text-sm">
                <p>{revision.summary}</p>
                <p className="text-xs text-muted-foreground">
                  {revision.by}, {revision.when}
                </p>
              </li>
            ))}
          </ol>
        )}
      </PopoverPopup>
    </Popover>
  );
}

export function ChangesDocument({
  library,
  view,
  skill,
  drafts,
  actions,
}: {
  readonly library: SampleLibrary;
  readonly view: ChangesView;
  readonly skill: SampleSkill | null;
  readonly drafts: ReadonlyArray<ChangesDraft>;
  readonly actions: ChangesActions;
}) {
  const files = skill?.files ?? [];
  const [chosenPath, setChosenPath] = useState(
    () =>
      files.find((file) => drafts.some((draft) => draft.key === draftKey(view, file.path)))?.path ??
      MAIN_FILE,
  );
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const file = files.find((candidate) => candidate.path === chosenPath) ?? files[0];
  const part = view.kind === "instructions" ? view.part : null;
  const path = part ? INSTRUCTIONS_FILE : (file?.path ?? MAIN_FILE);
  const saved = part ? partContents(library.instructions, part) : (file?.contents ?? "");
  const key = draftKey(view, path);
  const draft = drafts.find((candidate) => candidate.key === key);
  const contents = draft?.contents ?? saved;
  const dirty = draft !== undefined && draft.contents !== saved;
  const markdown = path.endsWith(".md");
  const preview = markdown && mode === "preview";

  const save = () => {
    if (draft && dirty) actions.saveDraft(draft);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      event.stopPropagation();
      save();
    }
  };

  const revisions = skill
    ? skill.history
    : library.activity
        .filter((entry) => entry.text === "Edited instructions")
        .map((entry) => ({ id: entry.id, when: entry.when, by: entry.by, summary: entry.text }));
  const offRows = part ? partReach(library, part) : library.computers;

  return (
    <article className="space-y-4" onKeyDown={onKeyDown}>
      <div className="space-y-2">
        <nav aria-label="Breadcrumb" className="-ms-2 flex min-w-0 items-center gap-1 text-sm">
          <Button size="sm" variant="ghost-muted" onClick={actions.goHome}>
            <ArrowLeftIcon />
            Changes
          </Button>
          <span aria-hidden className="text-muted-foreground/50">
            /
          </span>
          <span className="truncate px-1.5 text-muted-foreground">
            {skill ? skill.name : "Instructions"}
          </span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 basis-64">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                ref={focusHeading}
                tabIndex={-1}
                className="text-lg font-semibold wrap-anywhere outline-none"
              >
                {skill
                  ? skill.name
                  : `Instructions for ${partName(library, part ?? { kind: "shared" })}`}
              </h2>
              {skill?.source ? <Badge variant="outline">{skill.source}</Badge> : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <Button size="sm" variant="ghost" onClick={actions.focusField}>
              <BotIcon />
              Ask an agent
            </Button>
            <HistoryButton revisions={revisions} />
            {skill ? (
              <Button
                size="sm"
                variant="ghost-destructive"
                onClick={() => actions.remove([skill.id])}
              >
                <Trash2Icon />
                Delete
              </Button>
            ) : null}
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {skill ? skill.description : part ? partExplanation(library, part) : null}
        </p>
      </div>

      <Reach
        summary={
          skill
            ? deliverySentence(library, skill)
            : part?.kind === "computer"
              ? offRows
                  .map((computer) => `${computer.name}: ${instructionsReach(computer)}`)
                  .join("")
              : "Synced computers get changes when they are awake."
        }
        rows={offRows.map((computer) => ({
          computer,
          text: skill ? computerSentence(computer, skill) : instructionsReach(computer),
        }))}
      />

      {skill?.conflict ? (
        <section aria-label="Two versions" className="space-y-2">
          <h3 className="text-sm font-medium">Pick a version</h3>
          <ConflictChoice library={library} skill={skill} actions={actions} />
        </section>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-border/60 bg-card/40 shadow-xs/5 has-[textarea:focus-visible]:border-ring">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 px-2 py-1.5">
          <div className="min-w-0 overflow-x-auto">
            {part ? (
              <InstructionsSwitcher library={library} part={part} actions={actions} />
            ) : files.length > 1 ? (
              <ToggleGroup
                aria-label="File"
                value={[path]}
                onValueChange={(value: ReadonlyArray<string>) => {
                  if (value[0]) setChosenPath(value[0]);
                }}
              >
                {files.map((option) => (
                  <ToggleGroupItem key={option.path} value={option.path}>
                    {option.script ? <TerminalIcon aria-label="Script" /> : null}
                    <span dir="ltr">{option.path}</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            ) : (
              <span dir="ltr" className="px-1.5 text-xs text-muted-foreground">
                {path}
              </span>
            )}
          </div>
          <div className="ms-auto flex items-center gap-2">
            {markdown ? (
              <ToggleGroup
                aria-label="View"
                value={[mode]}
                onValueChange={(value: ReadonlyArray<string>) => {
                  if (value[0] === "edit" || value[0] === "preview") setMode(value[0]);
                }}
              >
                <ToggleGroupItem value="edit">Edit</ToggleGroupItem>
                <ToggleGroupItem value="preview">Preview</ToggleGroupItem>
              </ToggleGroup>
            ) : null}
            {dirty ? (
              <Button size="sm" variant="ghost" onClick={() => actions.discardDraft(key)}>
                Discard
              </Button>
            ) : null}
            <Button size="sm" disabled={!dirty} onClick={save}>
              Save
            </Button>
          </div>
        </div>
        {preview ? (
          <div className="min-h-80 px-4 py-3">
            {contents.trim() === "" ? (
              <p className="text-sm text-muted-foreground">Nothing here yet.</p>
            ) : (
              <ChatMarkdown text={maskMarkdownFrontmatter(contents)} cwd={undefined} />
            )}
          </div>
        ) : (
          <textarea
            key={key}
            dir="ltr"
            aria-label={path}
            spellCheck={false}
            value={contents}
            placeholder={
              part && part.kind !== "shared"
                ? `Nothing extra for ${partName(library, part)} yet. Write what only applies here.`
                : "Write in Markdown"
            }
            onChange={(event) =>
              actions.setDraft({ key, view, path, contents: event.currentTarget.value })
            }
            className="field-sizing-content block min-h-80 w-full resize-none bg-transparent px-4 py-3 font-mono text-base leading-relaxed outline-none placeholder:text-placeholder sm:text-xs sm:leading-relaxed"
          />
        )}
      </div>
    </article>
  );
}
