import {
  BotIcon,
  EllipsisIcon,
  FileCodeIcon,
  FileTextIcon,
  HistoryIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "../../../ChatMarkdown";
import { EnvironmentMachineIcon } from "../../../EnvironmentMachineIcon";
import { Badge } from "../../../ui/badge";
import { Button } from "../../../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../../ui/menu";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../../ui/popover";
import { ScrollArea } from "../../../ui/scroll-area";
import { Sheet, SheetDescription, SheetPopup, SheetTitle } from "../../../ui/sheet";
import { Textarea } from "../../../ui/textarea";
import { toastManager } from "../../../ui/toast";
import { Toggle, ToggleGroup, ToggleGroupItem } from "../../../ui/toggle-group";
import { type ComputersPage, skillDraftPrefix, unsavedFiles } from "./ComputersModel";
import { CopyState, Notice, SourceEditor } from "./ComputersParts";
import { sampleActions, type SampleSkill } from "./sampleLibrary";

const withoutFrontmatter = (contents: string) => contents.replace(/^---\n[\s\S]*?\n---\n*/, "");

function updateSkill(skill: SampleSkill) {
  sampleActions.updateFromSource(skill.id);
  toastManager.add({ type: "success", title: `Updated ${skill.name} from ${skill.source}` });
}

function AskAgent({ skill }: { readonly skill: SampleSkill }) {
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState("");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        <BotIcon />
        Ask an agent
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            setOpen(false);
            setRequest("");
            toastManager.add({
              type: "success",
              title: `Started a thread about ${skill.name}`,
              description: request.trim() || "The agent has the skill and waits for your message.",
            });
          }}
        >
          <PopoverTitle>What should change in {skill.name}?</PopoverTitle>
          <Textarea
            aria-label="What should change"
            placeholder="Make the steps shorter"
            rows={3}
            size="sm"
            value={request}
            onChange={(event) => setRequest(event.target.value)}
          />
          <div className="flex justify-end">
            <Button size="sm" type="submit">
              Start thread
            </Button>
          </div>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

function SkillEditor({
  page,
  skill,
}: {
  readonly page: ComputersPage;
  readonly skill: SampleSkill;
}) {
  const [path, setPath] = useState("SKILL.md");
  const [preview, setPreview] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const file = skill.files.find((candidate) => candidate.path === path) ?? skill.files[0];
  if (!file) return null;
  const prefix = skillDraftPrefix(skill.id);
  const contents = page.drafts.values[`${prefix}${file.path}`] ?? file.contents;
  const unsaved = unsavedFiles(skill, page.drafts);
  const canPreview = file.path.endsWith(".md");
  const followers = page.library.computers.filter(
    (computer) => !computer.home && page.syncOn(computer),
  );
  const waiting = followers.filter((computer) => !computer.online);
  const conflictComputer = page.library.computers.find(
    (computer) => computer.id === skill.conflict?.computerId,
  );
  const save = () => {
    if (unsaved.length === 0) return;
    for (const changed of unsaved) {
      const draft = page.drafts.values[`${prefix}${changed.path}`];
      if (draft !== undefined) sampleActions.saveFile(skill.id, changed.path, draft);
    }
    page.drafts.clear(prefix);
    toastManager.add({
      type: "success",
      title: `Saved ${skill.name}`,
      description: waiting.length
        ? `${waiting.map((computer) => computer.name).join(", ")} gets it when back online.`
        : "Every synced computer has it.",
    });
  };

  return (
    <>
      <div className="space-y-3 border-b px-4 pt-4 pb-3">
        <div className="space-y-1 pe-10">
          <SheetTitle>{skill.name}</SheetTitle>
          <SheetDescription>{skill.description}</SheetDescription>
          <p className="text-2xs text-muted-foreground">
            {skill.source ?? "Written by you"} · Edited {skill.edited} ·{" "}
            {skill.usesTotal === 0 ? "Never used" : `Last used ${skill.lastUsed}`}
          </p>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {page.library.computers.map((computer) => (
            <li key={computer.id} className="flex items-center gap-1.5 text-xs">
              <EnvironmentMachineIcon
                aria-hidden
                kind={computer.kind}
                className="size-3.5 text-muted-foreground"
              />
              <span>{computer.name}</span>
              <CopyState
                state={page.skillState(skill, computer)}
                quiet={page.skillState(skill, computer) === "current"}
              />
            </li>
          ))}
        </ul>
        {conflictComputer ? (
          <Notice
            tone="error"
            action={
              <Button
                size="xs"
                variant="destructive-outline"
                onClick={() => page.openConflict(skill.id)}
              >
                Resolve
              </Button>
            }
          >
            {conflictComputer.name} has a different version of this skill.
          </Notice>
        ) : null}
        {skill.updateAvailable ? (
          <Notice
            tone="info"
            action={
              <Button size="xs" variant="outline" onClick={() => updateSkill(skill)}>
                Update
              </Button>
            }
          >
            {skill.source} has a newer version.
          </Notice>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            aria-label="View"
            value={[canPreview && preview ? "preview" : "edit"]}
            onValueChange={(value) => {
              if (value[0]) setPreview(value[0] === "preview");
            }}
          >
            <ToggleGroupItem value="edit">Edit</ToggleGroupItem>
            <ToggleGroupItem value="preview" disabled={!canPreview}>
              Preview
            </ToggleGroupItem>
          </ToggleGroup>
          <div className="ms-auto flex items-center gap-2">
            <AskAgent skill={skill} />
            <Toggle
              size="sm"
              variant="outline"
              pressed={historyOpen}
              onPressedChange={setHistoryOpen}
            >
              <HistoryIcon />
              History
            </Toggle>
            <Menu>
              <MenuTrigger
                render={<Button aria-label="More actions" size="icon-sm" variant="ghost" />}
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {skill.source ? (
                  <MenuItem disabled={!skill.updateAvailable} onClick={() => updateSkill(skill)}>
                    <RefreshCwIcon />
                    {skill.updateAvailable ? "Update from source" : "No update from source"}
                  </MenuItem>
                ) : null}
                <MenuItem variant="destructive" onClick={() => page.deleteSkills([skill.id])}>
                  <Trash2Icon />
                  Delete
                </MenuItem>
              </MenuPopup>
            </Menu>
          </div>
        </div>
      </div>
      {historyOpen ? (
        <div className="max-h-48 shrink-0 overflow-y-auto border-b bg-muted/40 px-4 py-2">
          <ol className="divide-y divide-border/60">
            {skill.history.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5 text-xs"
              >
                <span>{entry.summary}</span>
                <span className="text-2xs text-muted-foreground">
                  {entry.by} · {entry.when}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {skill.files.length > 1 ? (
        <nav
          aria-label="Files"
          className="flex shrink-0 gap-1 overflow-x-auto border-b px-3 py-1.5"
        >
          {skill.files.map((candidate) => (
            <Button
              key={candidate.path}
              size="xs"
              variant={candidate.path === file.path ? "secondary" : "ghost-muted"}
              aria-current={candidate.path === file.path ? "true" : undefined}
              onClick={() => setPath(candidate.path)}
            >
              {candidate.script ? <FileCodeIcon /> : <FileTextIcon />}
              <span dir="ltr">{candidate.path}</span>
              {unsaved.includes(candidate) ? <Badge size="sm">Edited</Badge> : null}
            </Button>
          ))}
        </nav>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col">
        {canPreview && preview ? (
          <ScrollArea>
            <div className="px-4 py-3">
              <ChatMarkdown cwd={undefined} text={withoutFrontmatter(contents)} />
            </div>
          </ScrollArea>
        ) : (
          <SourceEditor
            key={file.path}
            label={`Source of ${file.path}`}
            value={contents}
            onChange={(value) => page.drafts.set(`${prefix}${file.path}`, value)}
            onSave={save}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2.5">
        <p className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground">
          {unsaved.length > 0
            ? `Saves to ${page.home.name} and ${followers.length} other ${followers.length === 1 ? "computer" : "computers"}.`
            : "Everything is saved."}
        </p>
        {unsaved.length > 0 ? (
          <Button size="sm" variant="ghost" onClick={() => page.drafts.clear(prefix)}>
            Discard
          </Button>
        ) : null}
        <Button size="sm" disabled={unsaved.length === 0} onClick={save}>
          Save
        </Button>
      </div>
    </>
  );
}

export function SkillSheet({
  page,
  skillId,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly skillId: string | null;
  readonly onClose: () => void;
}) {
  const skill = page.library.skills.find((candidate) => candidate.id === skillId);
  return (
    <Sheet
      open={skill !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetPopup className="max-w-2xl">
        {skill ? <SkillEditor key={skill.id} page={page} skill={skill} /> : null}
      </SheetPopup>
    </Sheet>
  );
}

export function InstructionsSheet({
  page,
  open,
  onClose,
}: {
  readonly page: ComputersPage;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const [part, setPart] = useState("shared");
  const { shared, byProvider } = page.library.instructions;
  const saved = part === "shared" ? shared : (byProvider[part] ?? "");
  const key = `instructions:part:${part}`;
  const value = page.drafts.values[key] ?? saved;
  const dirty = value !== saved;
  const save = () => {
    if (!dirty) return;
    sampleActions.setInstructions(
      part === "shared" ? { kind: "shared" } : { kind: "provider", name: part },
      value,
    );
    page.instructionsSaved(
      page.library.computers.filter(
        (computer) => part === "shared" || computer.providers.includes(part),
      ),
    );
    page.drafts.clear(key);
    toastManager.add({ type: "success", title: "Saved instructions" });
  };
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetPopup className="max-w-2xl">
        <div className="space-y-3 border-b px-4 pt-4 pb-3">
          <div className="space-y-1 pe-10">
            <SheetTitle>Instructions</SheetTitle>
            <SheetDescription>
              Every agent reads the shared part. Then it reads the part for its provider, then the
              part for the computer it runs on.
            </SheetDescription>
          </div>
          <div className="overflow-x-auto">
            <ToggleGroup
              aria-label="Part"
              value={[part]}
              onValueChange={(next) => {
                if (next[0]) setPart(next[0]);
              }}
            >
              <ToggleGroupItem value="shared">Shared</ToggleGroupItem>
              {Object.keys(byProvider).map((provider) => (
                <ToggleGroupItem key={provider} value={provider}>
                  {provider} only
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>For one computer:</span>
            {page.library.computers.map((computer) => (
              <Button
                key={computer.id}
                size="xs"
                variant="outline"
                onClick={() => {
                  onClose();
                  page.openComputer(computer.id);
                }}
              >
                {computer.name}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <SourceEditor
            key={part}
            label={part === "shared" ? "Shared instructions" : `${part} instructions`}
            placeholder={`Only ${part} reads this part. Nothing here yet.`}
            value={value}
            onChange={(next) => page.drafts.set(key, next)}
            onSave={save}
          />
        </div>
        <div className="flex items-center justify-end gap-2 border-t bg-muted/40 px-4 py-2.5">
          {dirty ? (
            <Button size="sm" variant="ghost" onClick={() => page.drafts.clear(key)}>
              Discard
            </Button>
          ) : null}
          <Button size="sm" disabled={!dirty} onClick={save}>
            Save
          </Button>
        </div>
      </SheetPopup>
    </Sheet>
  );
}
