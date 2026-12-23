import { useState } from "react";

import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "~/components/ui/empty";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";
import { type LibraryDialog, LibraryDialogs } from "./LibraryDialogs";
import { type DocumentControls, InstructionsDocument, SkillDocument } from "./LibraryDocument";
import { LibraryList } from "./LibraryList";
import {
  type Drafts,
  type EditorMode,
  type InstructionPart,
  type LibraryItem,
  partKey,
  partLabel,
  partText,
} from "./LibraryModel";
import { sampleActions, type SampleSkill, useSampleLibrary } from "./sampleLibrary";

export function LibraryDirection() {
  const library = useSampleLibrary();
  const firstSkill = library.skills[0];
  const [open, setOpen] = useState<LibraryItem | null>(
    firstSkill
      ? { kind: "skill", id: firstSkill.id }
      : { kind: "instructions", part: { kind: "shared" } },
  );
  const [showDocument, setShowDocument] = useState(false);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<EditorMode>("edit");
  const [drafts, setDrafts] = useState<Drafts>({});
  const [dialog, setDialog] = useState<LibraryDialog>(null);
  const skill =
    open?.kind === "skill" ? library.skills.find((candidate) => candidate.id === open.id) : null;

  const openItem = (item: LibraryItem) => {
    setOpen(item);
    setShowDocument(true);
  };
  const dropDrafts = (matches: (key: string) => boolean) =>
    setDrafts((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => !matches(key))),
    );
  const dropSkillDrafts = (names: ReadonlyArray<string>) =>
    dropDrafts((key) => names.some((name) => key.startsWith(`skill:${name}:`)));
  const controls: DocumentControls = {
    drafts,
    mode,
    onModeChange: setMode,
    onDraft: (key, contents) => setDrafts((current) => ({ ...current, [key]: contents })),
    onDropDrafts: (keys) => dropDrafts((key) => keys.includes(key)),
    onBack: () => setShowDocument(false),
  };
  const restore = (id: string) => {
    sampleActions.restoreSkill(id);
    openItem({ kind: "skill", id });
  };
  const remove = (target: SampleSkill) => {
    const index = library.skills.findIndex((candidate) => candidate.id === target.id);
    const next = library.skills[index + 1] ?? library.skills[index - 1];
    sampleActions.deleteSkill(target.id);
    setOpen(next ? { kind: "skill", id: next.id } : null);
    setShowDocument(false);
    const toastId = toastManager.add({
      type: "success",
      title: `Deleted ${target.name}`,
      description: "It stays in Recently deleted.",
      actionProps: {
        children: "Undo",
        onClick: () => {
          toastManager.close(toastId);
          restore(target.id);
        },
      },
    });
  };
  const resolve = (target: SampleSkill, choice: "mine" | "theirs" | "both") => {
    sampleActions.resolveConflict(target.id, choice);
    const nameOf = (id: string | undefined) =>
      library.computers.find((computer) => computer.id === id)?.name ?? "the other computer";
    const home = library.computers.find((computer) => computer.home)?.name ?? "the home computer";
    toastManager.add({
      type: "success",
      title:
        choice === "mine"
          ? `Kept ${home}'s ${target.name}`
          : choice === "theirs"
            ? `Now using ${nameOf(target.conflict?.computerId)}'s ${target.name}`
            : `Kept both: ${target.name} and ${target.name}-2`,
    });
  };
  const removeInstructions = (part: InstructionPart) => {
    const contents = partText(library, part);
    sampleActions.setInstructions(part, "");
    dropDrafts((key) => key === partKey(part));
    setOpen({ kind: "instructions", part: { kind: "shared" } });
    setShowDocument(false);
    const toastId = toastManager.add({
      type: "success",
      title: `Removed the ${partLabel(library, part)} instructions`,
      actionProps: {
        children: "Undo",
        onClick: () => {
          toastManager.close(toastId);
          sampleActions.setInstructions(part, contents);
          openItem({ kind: "instructions", part });
        },
      },
    });
  };

  return (
    <div className="@container/library flex min-h-0 min-w-0 flex-1">
      <div
        className={cn(
          "min-h-0 w-full shrink-0 flex-col border-border/60 @2xl/library:flex @2xl/library:w-72 @2xl/library:border-e",
          showDocument ? "hidden" : "flex",
        )}
      >
        <LibraryList
          library={library}
          drafts={drafts}
          open={open}
          query={query}
          onQueryChange={setQuery}
          onOpen={openItem}
          onNew={() => setDialog("new")}
          onFromRepo={() => setDialog("repo")}
          onRestore={restore}
        />
      </div>
      <main
        aria-label="Open item"
        className={cn("min-h-0 min-w-0 flex-1 @2xl/library:flex", showDocument ? "flex" : "hidden")}
      >
        {skill ? (
          <SkillDocument
            key={skill.id}
            library={library}
            skill={skill}
            controls={controls}
            onDelete={() => remove(skill)}
            onResolve={(choice) => resolve(skill, choice)}
          />
        ) : open?.kind === "instructions" ? (
          <InstructionsDocument
            key={partKey(open.part)}
            library={library}
            part={open.part}
            controls={controls}
            onOpenShared={() => openItem({ kind: "instructions", part: { kind: "shared" } })}
            onRemove={() => removeInstructions(open.part)}
          />
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Nothing open</EmptyTitle>
              <EmptyDescription>Pick a skill from the list, or add one.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </main>
      <LibraryDialogs
        open={dialog}
        skills={library.skills}
        onClose={() => setDialog(null)}
        onCreate={(name, description) => {
          sampleActions.createSkill(name, description);
          dropSkillDrafts([name]);
          setDialog(null);
          setQuery("");
          setMode("edit");
          openItem({ kind: "skill", id: name });
        }}
        onInstall={(names) => {
          sampleActions.install(names);
          dropSkillDrafts(names);
          setDialog(null);
          setQuery("");
          const first = names[0];
          if (first) openItem({ kind: "skill", id: first });
          toastManager.add({
            type: "success",
            title: `Added ${new Intl.ListFormat("en").format(names)}`,
          });
        }}
      />
    </div>
  );
}
