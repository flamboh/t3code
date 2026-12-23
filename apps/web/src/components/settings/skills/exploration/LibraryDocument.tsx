import {
  BotIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  EllipsisIcon,
  FileTerminalIcon,
  HistoryIcon,
  PencilIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button, InlineButton } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import {
  Popover,
  PopoverClose,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "~/components/ui/popover";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";
import { LibraryConflict } from "./LibraryConflict";
import { ComputerIcon } from "./LibraryList";
import {
  type Drafts,
  type EditorMode,
  fileKey,
  type InstructionPart,
  instructionReach,
  partKey,
  partLabel,
  partText,
  type Reach,
  SKILL_FILE,
  skillContents,
  skillIsDirty,
  skillReach,
  splitSkillFile,
  withDescription,
} from "./LibraryModel";
import { sampleActions, type SampleLibrary, type SampleSkill } from "./sampleLibrary";

const TONE_DOT = {
  good: "bg-success",
  quiet: "bg-muted-foreground/50",
  warning: "bg-warning",
} as const;

export interface DocumentControls {
  readonly drafts: Drafts;
  readonly mode: EditorMode;
  readonly onModeChange: (mode: EditorMode) => void;
  readonly onDraft: (key: string, contents: string) => void;
  readonly onDropDrafts: (keys: ReadonlyArray<string>) => void;
  readonly onBack: () => void;
}

function ReachStatus({ reach }: { readonly reach: Reach }) {
  return (
    <Popover>
      <PopoverTrigger render={<InlineButton tone="muted" />}>
        <span
          aria-hidden
          className={cn("me-1.5 size-1.5 shrink-0 rounded-full", TONE_DOT[reach.tone])}
        />
        {reach.summary}
        <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
      </PopoverTrigger>
      <PopoverPopup align="start" width="lg" padding="compact">
        <PopoverTitle className="my-1.5">Where this is</PopoverTitle>
        <ul className="divide-y divide-border/60">
          {reach.rows.map((row) => (
            <li key={row.computer.id} className="flex min-h-10 items-center gap-2 py-1.5 text-sm">
              <ComputerIcon kind={row.computer.kind} />
              <span className="min-w-0 truncate">{row.computer.name}</span>
              {row.computer.home ? (
                <span className="text-xs text-muted-foreground">Home</span>
              ) : null}
              <span
                className={cn(
                  "ms-auto text-end text-xs",
                  row.tone === "warning" ? "text-warning-foreground" : "text-muted-foreground",
                )}
              >
                {row.text}
              </span>
              {row.computer.syncEnabled ? null : (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    sampleActions.enableSync(row.computer.id);
                    toastManager.add({
                      type: "success",
                      title: `${row.computer.name} now gets the whole library`,
                    });
                  }}
                >
                  Turn on
                </Button>
              )}
            </li>
          ))}
        </ul>
        {reach.rows.some((row) => !row.computer.syncEnabled) ? (
          <p className="border-t border-border/60 py-2 text-xs text-muted-foreground">
            Turning sync on sends the whole library to that computer.
          </p>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

const REQUESTS = ["Make it shorter", "Check it for mistakes", "Test it on a real task"] as const;

function AskAgent({ name }: { readonly name: string }) {
  const [request, setRequest] = useState("");
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        <BotIcon />
        Ask an agent
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <div className="space-y-3">
          <PopoverTitle>What should it do with {name}?</PopoverTitle>
          <Textarea
            size="sm"
            rows={3}
            aria-label="Request"
            placeholder="Add a step about screenshots"
            value={request}
            onChange={(event) => setRequest(event.target.value)}
          />
          <div className="flex flex-wrap gap-1.5">
            {REQUESTS.map((text) => (
              <Button key={text} size="xs" variant="outline" onClick={() => setRequest(text)}>
                {text}
              </Button>
            ))}
          </div>
          <div className="flex justify-end">
            <PopoverClose
              render={<Button size="sm" disabled={request.trim() === ""} />}
              onClick={() => {
                toastManager.add({
                  type: "success",
                  title: `Asked an agent about ${name}`,
                  description: `"${request.trim()}" would open as a new thread.`,
                });
                setRequest("");
              }}
            >
              Start thread
            </PopoverClose>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function HistoryButton({ skill }: { readonly skill: SampleSkill }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="ghost" />}>
        <HistoryIcon />
        History
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" padding="compact">
        <PopoverTitle className="my-1.5">History</PopoverTitle>
        <ol className="divide-y divide-border/60">
          {skill.history.map((revision) => (
            <li key={revision.id} className="py-2 text-sm">
              <p>{revision.summary}</p>
              <p className="text-xs text-muted-foreground">
                {revision.by}, {revision.when}
              </p>
            </li>
          ))}
        </ol>
      </PopoverPopup>
    </Popover>
  );
}

function DocumentFrame({
  reach,
  dirty,
  actions,
  children,
  onSave,
  onDiscard,
  onBack,
}: {
  readonly reach: Reach;
  readonly dirty: boolean;
  readonly actions: ReactNode;
  readonly children: ReactNode;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly onBack: () => void;
}) {
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key.toLowerCase() !== "s" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        if (dirty) onSave();
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1.5 border-b border-border/60 px-3 py-2 @2xl/library:min-h-12 @2xl/library:px-5">
        <div className="me-auto @2xl/library:hidden">
          <Button size="icon-sm" variant="ghost" aria-label="Back to the list" onClick={onBack}>
            <ChevronLeftIcon className="rtl:-scale-x-100" />
          </Button>
        </div>
        <div className="order-last w-full min-w-0 text-xs [--inline-button-text-align:start] [--inline-button-white-space:normal] @2xl/library:order-none @2xl/library:w-auto @2xl/library:flex-1">
          <ReachStatus reach={reach} />
        </div>
        {actions}
      </div>
      <ScrollArea radius="none" focusRing={false}>
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 px-4 py-5 @2xl/library:px-8">
          {children}
        </div>
      </ScrollArea>
      {dirty ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/60 px-3 py-2 @2xl/library:px-5">
          <p role="status" className="me-auto text-xs text-muted-foreground">
            Unsaved edits
          </p>
          <Button size="sm" variant="ghost" onClick={onDiscard}>
            Discard
          </Button>
          <Button size="sm" onClick={onSave}>
            Save
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Editor({
  label,
  value,
  markdown,
  mode,
  onModeChange,
  onChange,
  files,
  placeholder,
}: {
  readonly label: string;
  readonly value: string;
  readonly markdown: boolean;
  readonly mode: EditorMode;
  readonly onModeChange: (mode: EditorMode) => void;
  readonly onChange: (value: string) => void;
  readonly files?: ReactNode;
  readonly placeholder: string;
}) {
  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex min-h-9 items-center gap-3 border-b border-border/60 pb-2">
        <div className="min-w-0 flex-1 overflow-x-auto">{files}</div>
        {markdown ? (
          <ToggleGroup
            aria-label="Editor mode"
            value={[mode]}
            onValueChange={(next) => {
              if (next[0] === "edit" || next[0] === "preview") onModeChange(next[0]);
            }}
          >
            <Toggle value="edit">Edit</Toggle>
            <Toggle value="preview">Preview</Toggle>
          </ToggleGroup>
        ) : null}
      </div>
      {markdown && mode === "preview" ? (
        value.trim() === "" ? (
          <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>
        ) : (
          <ChatMarkdown text={value} cwd={undefined} />
        )
      ) : (
        <textarea
          key={label}
          aria-label={label}
          dir={markdown ? "auto" : "ltr"}
          spellCheck={markdown}
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="field-sizing-content min-h-72 w-full flex-1 resize-none bg-transparent font-mono text-base leading-relaxed text-foreground outline-none wrap-anywhere placeholder:text-placeholder sm:text-sm"
        />
      )}
    </div>
  );
}

export function SkillDocument({
  library,
  skill,
  controls,
  onDelete,
  onResolve,
}: {
  readonly library: SampleLibrary;
  readonly skill: SampleSkill;
  readonly controls: DocumentControls;
  readonly onDelete: () => void;
  readonly onResolve: (choice: "mine" | "theirs" | "both") => void;
}) {
  const [path, setPath] = useState(SKILL_FILE);
  const { drafts } = controls;
  const file = skill.files.find((candidate) => candidate.path === path) ?? skill.files[0];
  const mainKey = fileKey(skill.id, SKILL_FILE);
  const main = drafts[mainKey] ?? skillContents(skill);
  const { head, body, description } = splitSkillFile(main);
  const dirty = skillIsDirty(skill, drafts);
  const activePath = file?.path ?? SKILL_FILE;
  const activeKey = fileKey(skill.id, activePath);
  const isMain = activePath === SKILL_FILE;
  const fileKeys = skill.files.map((candidate) => fileKey(skill.id, candidate.path));
  const update = () => {
    sampleActions.updateFromSource(skill.id);
    toastManager.add({ type: "success", title: `Updated ${skill.name} from ${skill.source}` });
  };
  const save = () => {
    for (const candidate of skill.files) {
      const draft = drafts[fileKey(skill.id, candidate.path)];
      if (draft !== undefined && draft !== candidate.contents)
        sampleActions.saveFile(skill.id, candidate.path, draft);
    }
    controls.onDropDrafts(fileKeys);
  };

  return (
    <DocumentFrame
      reach={skillReach(skill, library.computers)}
      dirty={dirty}
      onSave={save}
      onDiscard={() => controls.onDropDrafts(fileKeys)}
      onBack={controls.onBack}
      actions={
        <>
          <AskAgent name={skill.name} />
          <HistoryButton skill={skill} />
          <Menu>
            <MenuTrigger
              render={<Button size="icon-sm" variant="ghost" aria-label="More actions" />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem
                onClick={() =>
                  toastManager.add({
                    type: "info",
                    title: "Rename is not part of this sample",
                  })
                }
              >
                <PencilIcon />
                Rename
              </MenuItem>
              {skill.source ? (
                <MenuItem disabled={!skill.updateAvailable || dirty} onClick={update}>
                  <RefreshCwIcon />
                  {skill.updateAvailable ? "Update from source" : "No update from source"}
                </MenuItem>
              ) : null}
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={onDelete}>
                <Trash2Icon />
                Delete
              </MenuItem>
            </MenuPopup>
          </Menu>
        </>
      }
    >
      {skill.conflict ? (
        <LibraryConflict
          skill={skill}
          conflict={skill.conflict}
          computers={library.computers}
          dirty={dirty}
          onResolve={onResolve}
        />
      ) : null}
      <header className="space-y-1.5">
        <h2 dir="ltr" className="text-xl font-semibold wrap-anywhere">
          {skill.name}
        </h2>
        {description === null ? (
          <p className="text-sm text-muted-foreground">{skill.description}</p>
        ) : (
          <textarea
            aria-label="Description"
            dir="auto"
            rows={1}
            placeholder="Say when an agent should use this"
            value={description}
            onChange={(event) =>
              controls.onDraft(mainKey, withDescription(main, event.target.value))
            }
            className="field-sizing-content block w-full resize-none rounded-sm bg-transparent text-base text-muted-foreground outline-none placeholder:text-placeholder hover:text-foreground focus:text-foreground sm:text-sm"
          />
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>Edited {skill.edited}</span>
          <span>{skill.lastUsed === "never" ? "Never used" : `Last used ${skill.lastUsed}`}</span>
          <span>{skill.words.toLocaleString("en")} words</span>
          {skill.source ? (
            <span>
              From <bdi>{skill.source}</bdi>
            </span>
          ) : null}
          {skill.updateAvailable ? (
            <Button size="xs" variant="outline" disabled={dirty} onClick={update}>
              Update
            </Button>
          ) : null}
        </div>
      </header>
      <Editor
        label={`${skill.name}, ${activePath}`}
        value={isMain ? body : (drafts[activeKey] ?? file?.contents ?? "")}
        markdown={activePath.endsWith(".md")}
        mode={controls.mode}
        onModeChange={controls.onModeChange}
        onChange={(value) => controls.onDraft(activeKey, isMain ? head + value : value)}
        placeholder="Write the steps an agent should follow"
        files={
          skill.files.length > 1 ? (
            <ToggleGroup
              aria-label="Files"
              variant="default"
              size="xs"
              value={[activePath]}
              onValueChange={(next) => {
                if (next[0]) setPath(next[0]);
              }}
            >
              {skill.files.map((candidate) => (
                <Toggle key={candidate.path} value={candidate.path}>
                  {candidate.script ? <FileTerminalIcon aria-label="Script" /> : null}
                  <span dir="ltr">{candidate.path}</span>
                </Toggle>
              ))}
            </ToggleGroup>
          ) : (
            <span dir="ltr" className="text-xs text-muted-foreground">
              {activePath}
            </span>
          )
        }
      />
    </DocumentFrame>
  );
}

export function InstructionsDocument({
  library,
  part,
  controls,
  onOpenShared,
  onRemove,
}: {
  readonly library: SampleLibrary;
  readonly part: InstructionPart;
  readonly controls: DocumentControls;
  readonly onOpenShared: () => void;
  readonly onRemove: () => void;
}) {
  const key = partKey(part);
  const saved = partText(library, part);
  const value = controls.drafts[key] ?? saved;
  const label = partLabel(library, part);
  return (
    <DocumentFrame
      reach={instructionReach(library, part)}
      dirty={value !== saved}
      onSave={() => {
        sampleActions.setInstructions(part, value);
        controls.onDropDrafts([key]);
      }}
      onDiscard={() => controls.onDropDrafts([key])}
      onBack={controls.onBack}
      actions={
        <>
          <AskAgent
            name={part.kind === "shared" ? "the shared instructions" : `the ${label} instructions`}
          />
          {part.kind !== "shared" && saved.trim() !== "" ? (
            <Button size="sm" variant="ghost-destructive" onClick={onRemove}>
              <Trash2Icon />
              Remove
            </Button>
          ) : null}
        </>
      }
    >
      <header className="space-y-1.5">
        <h2 className="text-xl font-semibold">
          {part.kind === "shared" ? label : `Only for ${label}`}
        </h2>
        <p className="text-sm text-muted-foreground">
          {part.kind === "shared" ? (
            "Every agent on every computer reads this first."
          ) : (
            <>
              Agents {part.kind === "computer" ? `on ${label}` : `in ${label}`} read this after{" "}
              <InlineButton onClick={onOpenShared}>Shared for all</InlineButton>.
            </>
          )}
        </p>
      </header>
      <Editor
        label={`${label} instructions`}
        value={value}
        markdown
        mode={controls.mode}
        onModeChange={controls.onModeChange}
        onChange={(next) => controls.onDraft(key, next)}
        placeholder={
          part.kind === "shared"
            ? "How should agents work with you?"
            : `What is different ${part.kind === "computer" ? "on" : "in"} ${label}?`
        }
        files={
          <span dir="ltr" className="text-xs text-muted-foreground">
            AGENTS.md
          </span>
        }
      />
    </DocumentFrame>
  );
}
