import {
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  FolderGit2Icon,
  GlobeIcon,
  LaptopIcon,
  ListFilterIcon,
  MonitorIcon,
  PlusIcon,
  SearchIcon,
  ServerIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import {
  additionParts,
  type Drafts,
  type InstructionPart,
  itemKey,
  type LibraryItem,
  type LibrarySort,
  partKey,
  partLabel,
  partText,
  skillIsDirty,
  visibleSkills,
  waitingFor,
} from "./LibraryModel";
import type { SampleComputer, SampleLibrary, SampleSkill } from "./sampleLibrary";

const COMPUTER_ICONS = { laptop: LaptopIcon, desktop: MonitorIcon, server: ServerIcon } as const;

export function ComputerIcon({ kind }: { readonly kind: SampleComputer["kind"] }) {
  const Icon = COMPUTER_ICONS[kind];
  return <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
}

function PartIcon({
  library,
  part,
}: {
  readonly library: SampleLibrary;
  readonly part: InstructionPart;
}) {
  if (part.kind === "computer") {
    const computer = library.computers.find((candidate) => candidate.id === part.id);
    return <ComputerIcon kind={computer?.kind ?? "desktop"} />;
  }
  const Icon = part.kind === "shared" ? GlobeIcon : BotIcon;
  return <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
}

function Row({
  selected,
  onOpen,
  children,
}: {
  readonly selected: boolean;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onOpen}
        className="flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-start text-sm outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current]:bg-accent aria-[current]:text-accent-foreground @2xl/library:min-h-7"
      >
        {children}
      </button>
    </li>
  );
}

function UnsavedDot() {
  return (
    <span className="size-1.5 shrink-0 rounded-full bg-foreground/60">
      <span className="sr-only">Unsaved edits</span>
    </span>
  );
}

function SkillRow({
  skill,
  fact,
  waiting,
  dirty,
  selected,
  onOpen,
}: {
  readonly skill: SampleSkill;
  readonly fact: number;
  readonly waiting: ReadonlyArray<string>;
  readonly dirty: boolean;
  readonly selected: boolean;
  readonly onOpen: () => void;
}) {
  const waitingText = `Waiting for ${waiting.join(", ")}`;
  return (
    <Row selected={selected} onOpen={onOpen}>
      <span dir="ltr" className="min-w-0 truncate">
        {skill.name}
      </span>
      {dirty ? <UnsavedDot /> : null}
      <span className="ms-auto flex shrink-0 items-center gap-2">
        {skill.conflict ? (
          <Badge variant="warning">Conflict</Badge>
        ) : waiting.length > 0 ? (
          <Tooltip>
            <TooltipTrigger render={<span className="flex" />}>
              <ClockIcon aria-hidden className="size-3 text-muted-foreground" />
              <span className="sr-only">{waitingText}</span>
            </TooltipTrigger>
            <TooltipPopup>{waitingText}</TooltipPopup>
          </Tooltip>
        ) : null}
        <span className="min-w-6 text-end text-xs text-muted-foreground tabular-nums">
          {fact.toLocaleString("en")}
        </span>
      </span>
    </Row>
  );
}

function GroupHeader({
  title,
  children,
}: {
  readonly title: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-2 ps-2 pe-1 text-xs text-muted-foreground">
      <h3 className="font-medium">{title}</h3>
      {children}
    </div>
  );
}

export function LibraryList({
  library,
  drafts,
  open,
  query,
  onQueryChange,
  onOpen,
  onNew,
  onFromRepo,
  onRestore,
}: {
  readonly library: SampleLibrary;
  readonly drafts: Drafts;
  readonly open: LibraryItem | null;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onOpen: (item: LibraryItem) => void;
  readonly onNew: () => void;
  readonly onFromRepo: () => void;
  readonly onRestore: (id: string) => void;
}) {
  const [sort, setSort] = useState<LibrarySort>("edited");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const openKey = open ? itemKey(open) : null;
  const skills = visibleSkills(library.skills, query, sort, unusedOnly);
  const additions = additionParts(library);
  const hasText = (part: InstructionPart) => partText(library, part).trim() !== "";
  const missing = additions.filter((part) => !hasText(part));
  const needle = query.trim().toLowerCase();
  const shared: InstructionPart = { kind: "shared" };
  const parts = [
    shared,
    ...additions.filter(
      (part) => hasText(part) || openKey === partKey(part) || Boolean(drafts[partKey(part)]),
    ),
  ].filter(
    (part) =>
      needle === "" ||
      partLabel(library, part).toLowerCase().includes(needle) ||
      partText(library, part).toLowerCase().includes(needle),
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 p-3 pb-2">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            size="sm"
            aria-label="Search skills and instructions"
            placeholder="Search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </InputGroup>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost" aria-label="Sort and filter" />}
          >
            <ListFilterIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>Sort by</MenuGroupLabel>
              <MenuRadioGroup value={sort} onValueChange={(value: LibrarySort) => setSort(value)}>
                <MenuRadioItem value="edited">Recently edited</MenuRadioItem>
                <MenuRadioItem value="used">Most used</MenuRadioItem>
                <MenuRadioItem value="longest">Longest</MenuRadioItem>
              </MenuRadioGroup>
            </MenuGroup>
            <MenuSeparator />
            <MenuCheckboxItem checked={unusedOnly} onCheckedChange={setUnusedOnly}>
              Unused in 30 days
            </MenuCheckboxItem>
          </MenuPopup>
        </Menu>
        <Menu>
          <MenuTrigger render={<Button size="sm" variant="outline" />}>
            <PlusIcon />
            Add
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={onNew}>
              <SquarePenIcon />
              New skill
            </MenuItem>
            <MenuItem onClick={onFromRepo}>
              <FolderGit2Icon />
              From a repo
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      <ScrollArea radius="none">
        <nav aria-label="Library" className="space-y-3 px-2 pb-3">
          {parts.length > 0 ? (
            <section>
              <GroupHeader title="Instructions">
                {missing.length > 0 ? (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label="Add instructions for one computer or provider"
                        />
                      }
                    >
                      <PlusIcon />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuGroup>
                        <MenuGroupLabel>Add instructions only for</MenuGroupLabel>
                        {missing.map((part) => (
                          <MenuItem
                            key={partKey(part)}
                            onClick={() => onOpen({ kind: "instructions", part })}
                          >
                            <PartIcon library={library} part={part} />
                            {partLabel(library, part)}
                          </MenuItem>
                        ))}
                      </MenuGroup>
                    </MenuPopup>
                  </Menu>
                ) : null}
              </GroupHeader>
              <ul>
                {parts.map((part) => {
                  const key = partKey(part);
                  const draft = drafts[key];
                  return (
                    <Row
                      key={key}
                      selected={openKey === key}
                      onOpen={() => onOpen({ kind: "instructions", part })}
                    >
                      <PartIcon library={library} part={part} />
                      <span className="min-w-0 truncate">{partLabel(library, part)}</span>
                      {draft !== undefined && draft !== partText(library, part) ? (
                        <UnsavedDot />
                      ) : null}
                    </Row>
                  );
                })}
              </ul>
            </section>
          ) : null}
          <section>
            <GroupHeader title={`${unusedOnly ? "Unused skills" : "Skills"} (${skills.length})`}>
              {unusedOnly ? (
                <Button size="micro" variant="ghost-muted" onClick={() => setUnusedOnly(false)}>
                  <XIcon />
                  Show all
                </Button>
              ) : (
                <span className="pe-1">{sort === "longest" ? "Words" : "Uses, 30 days"}</span>
              )}
            </GroupHeader>
            <ul>
              {skills.map((skill) => (
                <SkillRow
                  key={skill.id}
                  skill={skill}
                  fact={sort === "longest" ? skill.words : skill.usesLast30Days}
                  waiting={waitingFor(skill, library.computers)}
                  dirty={skillIsDirty(skill, drafts)}
                  selected={openKey === `skill:${skill.id}`}
                  onOpen={() => onOpen({ kind: "skill", id: skill.id })}
                />
              ))}
            </ul>
            {skills.length === 0 ? (
              <div className="space-y-2 px-2 py-3 text-xs text-muted-foreground">
                <p>
                  {needle !== ""
                    ? "No skill matches your search."
                    : unusedOnly
                      ? "Every skill was used in the last 30 days."
                      : "No skills yet. Use Add to make one."}
                </p>
                {needle !== "" ? (
                  <Button size="xs" variant="outline" onClick={() => onQueryChange("")}>
                    Clear search
                  </Button>
                ) : null}
              </div>
            ) : null}
          </section>
          {library.deleted.length > 0 ? (
            <section>
              <Button
                size="xs"
                variant="ghost-muted"
                aria-expanded={showDeleted}
                onClick={() => setShowDeleted(!showDeleted)}
              >
                {showDeleted ? <ChevronDownIcon /> : <ChevronRightIcon />}
                Recently deleted ({library.deleted.length})
              </Button>
              {showDeleted ? (
                <ul>
                  {library.deleted.map((skill) => {
                    const taken = library.skills.some((other) => other.id === skill.id);
                    return (
                      <li
                        key={`${skill.id}:${skill.history.length}`}
                        className="flex min-h-8 items-center gap-2 ps-2 pe-1 text-sm text-muted-foreground"
                      >
                        <span dir="ltr" className="min-w-0 flex-1 truncate">
                          {skill.name}
                        </span>
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={taken}
                          onClick={() => onRestore(skill.id)}
                        >
                          {taken ? "Name in use" : "Restore"}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </section>
          ) : null}
        </nav>
      </ScrollArea>
    </div>
  );
}
