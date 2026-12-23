import {
  ArrowUpNarrowWideIcon,
  ChevronDownIcon,
  FileCodeIcon,
  FilePlusIcon,
  FolderGitIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { EnvironmentMachineIcon } from "../../../EnvironmentMachineIcon";
import { Badge } from "../../../ui/badge";
import { Button, InlineButton } from "../../../ui/button";
import { Checkbox } from "../../../ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../../ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../../ui/menu";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../../ui/popover";
import { PortalContainerContext } from "../../../ui/portal-container";
import { toastManager } from "../../../ui/toast";
import { Toggle } from "../../../ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../ui/tooltip";
import { ComputerView } from "./ComputersComputerView";
import { ConflictDialog, NewSkillDialog, RepoDialog, TurnOnDialog } from "./ComputersDialogs";
import {
  type CellState,
  type ComputersPage,
  copyKey,
  hasScripts,
  isDifferent,
  skillDraftPrefix,
  STATE_LABELS,
  stateSentence,
  unsavedFiles,
  useDrafts,
} from "./ComputersModel";
import { CopyActions, CopyState } from "./ComputersParts";
import { InstructionsSheet, SkillSheet } from "./ComputersSkillSheet";
import {
  sampleActions,
  type SampleComputer,
  type SampleSkill,
  type SampleSyncState,
  useSampleLibrary,
} from "./sampleLibrary";

const ROW_TINT =
  "bg-background from-muted/50 to-muted/50 group-hover/row:bg-linear-to-b group-has-data-popup-open/row:bg-linear-to-b";
const NAME_CELL = "sticky start-0 z-10 w-48 border-e sm:w-72";

function InstructionsActions({
  page,
  computer,
  onAct,
}: {
  readonly page: ComputersPage;
  readonly computer: SampleComputer;
  readonly onAct: () => void;
}) {
  return (
    <>
      <Button
        size="xs"
        onClick={() => {
          onAct();
          page.openComputer(computer.id);
        }}
      >
        Edit for this computer
      </Button>
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          onAct();
          page.openInstructions();
        }}
      >
        Edit shared
      </Button>
    </>
  );
}

function CopyCell({
  page,
  computer,
  subject,
  state,
  note,
  skill,
}: {
  readonly page: ComputersPage;
  readonly computer: SampleComputer;
  readonly subject: string;
  readonly state: CellState;
  readonly note?: string;
  readonly skill: SampleSkill | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <td className={cn("h-11 border-b p-0", ROW_TINT)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={`${subject} on ${computer.name}: ${STATE_LABELS[state]}`}
          render={
            <button
              type="button"
              className={cn(
                "flex h-11 w-full cursor-pointer items-center gap-2 px-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                state === "conflict"
                  ? "bg-destructive/8 hover:bg-destructive/16 data-popup-open:bg-destructive/16"
                  : "hover:bg-accent data-popup-open:bg-accent",
              )}
            />
          }
        >
          <CopyState state={state} quiet />
          {note ? <span className="truncate text-2xs text-muted-foreground">{note}</span> : null}
        </PopoverTrigger>
        <PopoverPopup align="start" width="md">
          <div className="space-y-3">
            <div className="space-y-1.5">
              <PopoverTitle>
                {subject} on {computer.name}
              </PopoverTitle>
              <CopyState state={state} />
              <p className="text-xs text-muted-foreground">
                {stateSentence(state, subject, computer, page.home)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {skill ? (
                <CopyActions
                  page={page}
                  skill={skill}
                  computer={computer}
                  onAct={() => setOpen(false)}
                  showOpen
                />
              ) : (
                <InstructionsActions page={page} computer={computer} onAct={() => setOpen(false)} />
              )}
            </div>
          </div>
        </PopoverPopup>
      </Popover>
    </td>
  );
}

function ComputerHeader({
  page,
  computer,
}: {
  readonly page: ComputersPage;
  readonly computer: SampleComputer;
}) {
  const different =
    page.library.skills.filter((skill) => isDifferent(page.skillState(skill, computer))).length +
    (isDifferent(page.instructionsState(computer)) ? 1 : 0);
  const syncOn = page.syncOn(computer);
  return (
    <th scope="col" className="sticky top-0 z-20 w-40 border-b bg-background p-0 font-normal">
      <button
        type="button"
        onClick={() => page.openComputer(computer.id)}
        className="flex h-14 w-full cursor-pointer flex-col justify-center gap-0.5 px-3 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex w-full min-w-0 items-center gap-1.5">
          <EnvironmentMachineIcon
            aria-hidden
            kind={computer.kind}
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="truncate text-xs font-medium" dir="auto">
            {computer.name}
          </span>
          {computer.home ? (
            <Badge size="sm" variant="secondary">
              Home
            </Badge>
          ) : null}
        </span>
        <span className="flex items-center gap-1.5 text-2xs whitespace-nowrap text-muted-foreground">
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              computer.online ? "bg-success" : "bg-muted-foreground/40",
            )}
          />
          {computer.online ? "Online" : computer.lastSeen}
          {syncOn ? (different > 0 ? ` · ${different} differ` : null) : " · Sync off"}
        </span>
      </button>
    </th>
  );
}

function InstructionsRow({ page }: { readonly page: ComputersPage }) {
  return (
    <tr className="group/row">
      <th
        scope="row"
        className={cn("h-11 border-b p-0 text-start font-normal", NAME_CELL, ROW_TINT)}
      >
        <button
          type="button"
          onClick={page.openInstructions}
          className="group/name flex h-11 w-full cursor-pointer flex-col justify-center ps-10 pe-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span className="text-sm font-medium group-hover/name:underline">Instructions</span>
          <span className="w-full truncate text-2xs text-muted-foreground">
            What every agent reads first
          </span>
        </button>
      </th>
      <td className={cn("border-b px-3 text-xs text-muted-foreground", ROW_TINT)}>Always</td>
      {page.library.computers.map((computer) => (
        <CopyCell
          key={computer.id}
          page={page}
          computer={computer}
          subject="Instructions"
          state={page.instructionsState(computer)}
          {...(page.library.instructions.byComputer[computer.id]?.trim()
            ? { note: "+ own part" }
            : {})}
          skill={null}
        />
      ))}
    </tr>
  );
}

function SkillRow({
  page,
  skill,
  selected,
  onSelect,
}: {
  readonly page: ComputersPage;
  readonly skill: SampleSkill;
  readonly selected: boolean;
  readonly onSelect: (selected: boolean) => void;
}) {
  return (
    <tr className="group/row">
      <th
        scope="row"
        className={cn("h-11 border-b p-0 text-start font-normal", NAME_CELL, ROW_TINT)}
      >
        <div className="flex h-11 items-center">
          <span className="flex h-full w-10 shrink-0 items-center ps-3">
            <Checkbox
              aria-label={`Select ${skill.name}`}
              checked={selected}
              onCheckedChange={onSelect}
            />
          </span>
          <button
            type="button"
            onClick={() => page.openSkill(skill.id)}
            className="group/name flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-center pe-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <span className="flex w-full min-w-0 items-center gap-1.5">
              <span className="truncate text-sm font-medium group-hover/name:underline" dir="auto">
                {skill.name}
              </span>
              {hasScripts(skill) ? (
                <FileCodeIcon
                  aria-label="Has scripts"
                  className="size-3 shrink-0 text-muted-foreground"
                />
              ) : null}
              {skill.updateAvailable ? (
                <Badge size="sm" variant="info">
                  Update
                </Badge>
              ) : null}
              {unsavedFiles(skill, page.drafts).length > 0 ? (
                <Badge size="sm" variant="warning">
                  Not saved
                </Badge>
              ) : null}
            </span>
            <span className="w-full truncate text-2xs text-muted-foreground" dir="auto">
              {skill.source ?? "Yours"} · {skill.description}
            </span>
          </button>
        </div>
      </th>
      <td className={cn("border-b px-3 whitespace-nowrap", ROW_TINT)}>
        <span className="block text-xs tabular-nums">
          {skill.usesLast30Days === 0 ? "None" : skill.usesLast30Days}
        </span>
        <span className="block text-2xs text-muted-foreground">
          {skill.usesTotal === 0 ? "never used" : skill.lastUsed}
        </span>
      </td>
      {page.library.computers.map((computer) => (
        <CopyCell
          key={computer.id}
          page={page}
          computer={computer}
          subject={skill.name}
          state={page.skillState(skill, computer)}
          skill={skill}
        />
      ))}
    </tr>
  );
}

function RecentlyDeleted({ page }: { readonly page: ComputersPage }) {
  const { deleted, skills } = page.library;
  if (deleted.length === 0) return null;
  return (
    <section className="sticky start-0 max-w-xl space-y-2 px-3 py-6">
      <h3 className="text-sm font-medium">Recently deleted</h3>
      <ul className="divide-y rounded-lg border">
        {deleted.map((skill, index) => {
          const nameTaken = skills.some((other) => other.id === skill.id);
          return (
            <li
              key={`${skill.id}-${deleted.length - index}`}
              className="flex min-h-10 items-center gap-3 px-3 py-1.5"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm" dir="auto">
                  {skill.name}
                </span>
                {nameTaken ? (
                  <span className="block text-2xs text-muted-foreground">
                    Delete the other {skill.name} first to bring this one back.
                  </span>
                ) : null}
              </span>
              <Button
                size="xs"
                variant="outline"
                disabled={nameTaken}
                onClick={() => sampleActions.restoreSkill(skill.id)}
              >
                Restore
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ComputersDirection() {
  const library = useSampleLibrary();
  const drafts = useDrafts();
  const [sheetContainer, setSheetContainer] = useState<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const [leastUsedFirst, setLeastUsedFirst] = useState(false);
  const [selected, setSelected] = useState<ReadonlyArray<string>>([]);
  const [copies, setCopies] = useState<Readonly<Record<string, SampleSyncState>>>({});
  const [turnedOff, setTurnedOff] = useState<ReadonlyArray<string>>([]);
  const [changedInstructions, setChangedInstructions] = useState<ReadonlyArray<string>>([]);
  const [skillId, setSkillId] = useState<string | null>(null);
  const [conflictId, setConflictId] = useState<string | null>(null);
  const [computerId, setComputerId] = useState<string | null>(null);
  const [turnOnId, setTurnOnId] = useState<string | null>(null);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [adding, setAdding] = useState<"new" | "repo" | null>(null);

  const home = library.computers.find((computer) => computer.home) ?? library.computers[0];
  if (!home) return null;

  const syncOn = (computer: SampleComputer) =>
    computer.syncEnabled && !turnedOff.includes(computer.id);
  const arrival = (computer: SampleComputer) => (computer.online ? "current" : "waiting");

  const page: ComputersPage = {
    library,
    home,
    drafts,
    syncOn,
    skillState: (skill, computer) => {
      if (!syncOn(computer)) return "off";
      if (skill.conflict?.computerId === computer.id) return "conflict";
      return copies[copyKey(skill.id, computer.id)] ?? skill.sync[computer.id] ?? "notInstalled";
    },
    instructionsState: (computer) => {
      if (!syncOn(computer)) return "off";
      return changedInstructions.includes(computer.id) ? arrival(computer) : "current";
    },
    openSkill: setSkillId,
    openConflict: setConflictId,
    openComputer: (id) => {
      setSkillId(null);
      setComputerId(id);
    },
    instructionsSaved: (computers) =>
      setChangedInstructions((current) => [
        ...current,
        ...computers.map((computer) => computer.id),
      ]),
    openInstructions: () => setInstructionsOpen(true),
    openTurnOn: setTurnOnId,
    turnOff: (computer) => {
      setTurnedOff((current) => [...current, computer.id]);
      toastManager.add({
        type: "success",
        title: `Sync is off for ${computer.name}`,
        description: "Its copies stay as they are.",
      });
    },
    putOn: (skill, computer) => {
      setCopies((current) => ({
        ...current,
        [copyKey(skill.id, computer.id)]: arrival(computer),
      }));
      toastManager.add({
        type: "success",
        title: computer.online
          ? `Installed ${skill.name} on ${computer.name}`
          : `${computer.name} gets ${skill.name} when it is back online`,
      });
    },
    takeOff: (skill, computer) => {
      setCopies((current) => ({
        ...current,
        [copyKey(skill.id, computer.id)]: "notInstalled",
      }));
      toastManager.add({
        type: "success",
        title: `Removed ${skill.name} from ${computer.name}`,
        description: "It is still in your library.",
      });
    },
    deleteSkills: (ids) => {
      for (const id of ids) sampleActions.deleteSkill(id);
      setSkillId(null);
      setSelected((current) => current.filter((id) => !ids.includes(id)));
      toastManager.add({
        type: "success",
        title: ids.length === 1 ? `Deleted ${ids[0]}` : `Deleted ${ids.length} skills`,
        description: "Restore is under the table.",
        actionProps: {
          children: "Undo",
          onClick: () => {
            for (const id of ids) sampleActions.restoreSkill(id);
          },
        },
      });
    },
  };

  const differs = (skill: SampleSkill) =>
    library.computers.some((computer) => isDifferent(page.skillState(skill, computer)));
  const instructionsDiffer = library.computers.some((computer) =>
    isDifferent(page.instructionsState(computer)),
  );
  const differenceCount = library.skills.filter(differs).length + (instructionsDiffer ? 1 : 0);
  const needle = query.trim().toLowerCase();
  const matching = library.skills.filter(
    (skill) =>
      (!onlyDifferences || differs(skill)) &&
      `${skill.name} ${skill.description} ${skill.source ?? "yours"}`
        .toLowerCase()
        .includes(needle),
  );
  const rows = leastUsedFirst
    ? matching.toSorted(
        (left, right) =>
          left.usesLast30Days - right.usesLast30Days || left.usesTotal - right.usesTotal,
      )
    : matching;
  const showInstructions =
    "instructions".includes(needle) && (!onlyDifferences || instructionsDiffer);
  const picked = selected.filter((id) => library.skills.some((skill) => skill.id === id));
  const visibleIds = rows.map((skill) => skill.id);
  const allPicked = visibleIds.length > 0 && visibleIds.every((id) => picked.includes(id));
  const openedComputer = library.computers.find((computer) => computer.id === computerId);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {openedComputer ? (
        <ComputerView page={page} computer={openedComputer} onBack={() => setComputerId(null)} />
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
            <div className="w-full sm:w-64">
              <InputGroup>
                <InputGroupAddon>
                  <SearchIcon aria-hidden />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="Search skills"
                  placeholder="Search skills"
                  size="sm"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </InputGroup>
            </div>
            <Toggle
              size="sm"
              variant="outline"
              pressed={onlyDifferences}
              onPressedChange={setOnlyDifferences}
            >
              Only differences
              <span className="text-xs text-muted-foreground tabular-nums">{differenceCount}</span>
            </Toggle>
            <div className="ms-auto flex items-center gap-2">
              {picked.length > 0 ? (
                <>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {picked.length} selected
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
                    Clear
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    onClick={() => page.deleteSkills(picked)}
                  >
                    Delete
                  </Button>
                </>
              ) : null}
              <Menu>
                <MenuTrigger render={<Button size="sm" />}>
                  <PlusIcon />
                  Add
                  <ChevronDownIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem onClick={() => setAdding("new")}>
                    <FilePlusIcon />
                    New skill
                  </MenuItem>
                  <MenuItem onClick={() => setAdding("repo")}>
                    <FolderGitIcon />
                    From a repo
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
            <table className="w-full table-fixed border-separate border-spacing-0">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className={cn(
                      "top-0 border-b bg-background p-0 text-start font-normal",
                      NAME_CELL,
                      "z-30",
                    )}
                  >
                    <label className="flex h-14 cursor-pointer items-center text-xs text-muted-foreground">
                      <span className="flex w-10 shrink-0 items-center ps-3">
                        <Checkbox
                          aria-label="Select all skills"
                          checked={allPicked}
                          indeterminate={picked.length > 0 && !allPicked}
                          onCheckedChange={(checked) => setSelected(checked ? visibleIds : [])}
                        />
                      </span>
                      {library.skills.length} skills
                    </label>
                  </th>
                  <th
                    scope="col"
                    aria-sort={leastUsedFirst ? "ascending" : "none"}
                    className="sticky top-0 z-20 w-26 border-b bg-background px-1 text-start font-normal"
                  >
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            aria-pressed={leastUsedFirst}
                            onClick={() => setLeastUsedFirst(!leastUsedFirst)}
                          />
                        }
                      >
                        Uses
                        {leastUsedFirst ? <ArrowUpNarrowWideIcon /> : null}
                      </TooltipTrigger>
                      <TooltipPopup>
                        {leastUsedFirst
                          ? "Least used first. Click for the normal order."
                          : "Uses in the last 30 days. Click to see the least used first."}
                      </TooltipPopup>
                    </Tooltip>
                  </th>
                  {library.computers.map((computer) => (
                    <ComputerHeader key={computer.id} page={page} computer={computer} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {showInstructions ? <InstructionsRow page={page} /> : null}
                {rows.map((skill) => (
                  <SkillRow
                    key={skill.id}
                    page={page}
                    skill={skill}
                    selected={picked.includes(skill.id)}
                    onSelect={(checked) =>
                      setSelected(
                        checked
                          ? [...picked, skill.id]
                          : picked.filter((candidate) => candidate !== skill.id),
                      )
                    }
                  />
                ))}
              </tbody>
            </table>
            {rows.length === 0 && !showInstructions ? (
              <p className="sticky start-0 max-w-xl px-3 py-6 text-sm text-muted-foreground">
                {needle
                  ? "No skill matches your search. "
                  : "Every synced computer is up to date. "}
                <InlineButton
                  onClick={() => {
                    setQuery("");
                    setOnlyDifferences(false);
                  }}
                >
                  Show everything
                </InlineButton>
              </p>
            ) : null}
            <RecentlyDeleted page={page} />
          </div>
        </>
      )}

      <div ref={setSheetContainer} />
      {sheetContainer ? (
        <PortalContainerContext value={sheetContainer}>
          <SkillSheet page={page} skillId={skillId} onClose={() => setSkillId(null)} />
          <InstructionsSheet
            page={page}
            open={instructionsOpen}
            onClose={() => setInstructionsOpen(false)}
          />
        </PortalContainerContext>
      ) : null}
      <ConflictDialog page={page} skillId={conflictId} onClose={() => setConflictId(null)} />
      <TurnOnDialog
        page={page}
        computerId={turnOnId}
        onClose={() => setTurnOnId(null)}
        onConfirm={(computer) => {
          setTurnOnId(null);
          setTurnedOff((current) => current.filter((id) => id !== computer.id));
          if (!computer.syncEnabled) sampleActions.enableSync(computer.id);
          toastManager.add({ type: "success", title: `Sync is on for ${computer.name}` });
        }}
      />
      <NewSkillDialog page={page} open={adding === "new"} onClose={() => setAdding(null)} />
      <RepoDialog
        page={page}
        open={adding === "repo"}
        onClose={() => setAdding(null)}
        onInstall={(names, computerIds) => {
          setAdding(null);
          for (const name of names) {
            sampleActions.deleteSkill(name);
            drafts.clear(skillDraftPrefix(name));
          }
          sampleActions.install(names);
          setCopies((current) => ({
            ...current,
            ...Object.fromEntries(
              names.flatMap((name) =>
                library.computers
                  .filter((computer) => !computer.home && syncOn(computer))
                  .map((computer) => [
                    copyKey(name, computer.id),
                    computerIds.includes(computer.id)
                      ? arrival(computer)
                      : ("notInstalled" as const),
                  ]),
              ),
            ),
          }));
          toastManager.add({ type: "success", title: `Installed ${names.join(", ")}` });
        }}
      />
    </div>
  );
}
