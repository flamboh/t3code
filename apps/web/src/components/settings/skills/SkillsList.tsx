import {
  askAgentPrompt,
  computersSummary,
  instructionParts,
  isUnsaved,
  itemLabel,
  itemMark,
  orphanConflicts,
  partKey,
  partLabel,
  type SkillMark,
  type SkillSort,
  skillKey,
  unusedSkillCount,
  usesOf,
  visibleSkills,
} from "@t3tools/client-runtime/skill-library";
import type { DeletedSkill, InstructionsPart, LibrarySkill, SkillId } from "@t3tools/contracts";
import { type Msg, msg, T, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  ClockIcon,
  CopyIcon,
  FolderGit2Icon,
  GlobeIcon,
  ListFilterIcon,
  MonitorSmartphoneIcon,
  PlusIcon,
  SearchIcon,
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
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { ConfirmDialog } from "./ConfirmDialog";
import { AgentIcon, AskAgent, MachineIcon } from "./DocumentParts";
import { instructionsDraftKey } from "./InstructionsDocument";
import type { AddDialog } from "./SkillDialogs";
import { type DraftStore, skillDraftPrefix, UnsavedDot } from "./SkillDocument";
import {
  failureToast,
  type OpenLibrary,
  useAgo,
  usePending,
  useSkillChange,
} from "./useSkillLibrary";

export type OpenItem =
  | { readonly kind: "skill"; readonly key: string }
  | { readonly kind: "instructions"; readonly part: InstructionsPart }
  | { readonly kind: "conflict"; readonly id: string }
  | { readonly kind: "computers" };

const MARK_TEXT: Record<Exclude<SkillMark, "conflict">, string | Msg> = {
  waiting: msg("Waiting for a computer"),
  blocked: msg("Something is in the way on a computer"),
  failed: msg("Could not sync to a computer"),
  sameName: msg("There is another skill with this name"),
};

const ROW_CLASS =
  "flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-start text-sm outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current]:bg-accent aria-[current]:text-accent-foreground @2xl/library:min-h-7";

function Mark({ mark }: { readonly mark: SkillMark | null }) {
  const m = useMessages();
  if (mark === null) return null;
  if (mark === "conflict") {
    return (
      <Badge variant="warning">
        <T context="two computers changed the same thing">Conflict</T>
      </Badge>
    );
  }
  const text = m(MARK_TEXT[mark]);
  const Icon = mark === "waiting" ? ClockIcon : mark === "sameName" ? CopyIcon : CircleAlertIcon;
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="flex" />}>
        <Icon
          aria-hidden
          className={mark === "waiting" ? "size-3 text-muted-foreground" : "size-3 text-warning"}
        />
        <span className="sr-only">{text}</span>
      </TooltipTrigger>
      <TooltipPopup>{text}</TooltipPopup>
    </Tooltip>
  );
}

function Row({
  selected,
  onOpen,
  children,
  action,
}: {
  readonly selected: boolean;
  readonly onOpen: () => void;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <li className="flex items-center gap-1">
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onOpen}
        className={ROW_CLASS}
      >
        {children}
      </button>
      {action}
    </li>
  );
}

function GroupHeader({
  title,
  children,
}: {
  readonly title: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-2 ps-2 pe-1 text-xs text-muted-foreground">
      <h3 className="font-medium">{title}</h3>
      {children}
    </div>
  );
}

function PartIcon({
  library,
  value,
}: {
  readonly library: OpenLibrary;
  readonly value: InstructionsPart;
}) {
  if (value.kind === "computer") {
    return <MachineIcon library={library} environmentId={value.environmentId} />;
  }
  if (value.kind === "provider") return <AgentIcon driver={value.driver} />;
  return <GlobeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
}

function InstructionsGroup({
  library,
  store,
  open,
  needle,
  onOpen,
}: {
  readonly library: OpenLibrary;
  readonly store: DraftStore;
  readonly open: OpenItem | null;
  readonly needle: string;
  readonly onOpen: (item: OpenItem) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { state, computers, problems } = library;
  const { present, missing } = instructionParts(state, computers);
  const openKey = open?.kind === "instructions" ? partKey(open.part) : null;
  const unsaved = (value: InstructionsPart) =>
    isUnsaved(store.drafts[instructionsDraftKey(library, value)]);
  const shown = [
    ...present,
    ...missing.filter((value) => partKey(value) === openKey || unsaved(value)),
  ].filter(
    (value) => needle === "" || partLabel(value, computers, m).toLowerCase().includes(needle),
  );
  if (shown.length === 0) return null;
  return (
    <section>
      <GroupHeader title={<T>Instructions</T>}>
        {missing.length > 0 && library.canChange ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Add instructions for one computer or agent`}
                />
              }
            >
              <PlusIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuGroup>
                <MenuGroupLabel>
                  <T context="followed by a list of computers and agents">Add only for</T>
                </MenuGroupLabel>
                {missing.map((value) => (
                  <MenuItem
                    key={partKey(value)}
                    onClick={() => onOpen({ kind: "instructions", part: value })}
                  >
                    <PartIcon library={library} value={value} />
                    {partLabel(value, computers, m)}
                  </MenuItem>
                ))}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        ) : null}
      </GroupHeader>
      <ul>
        {shown.map((value) => {
          const key = partKey(value);
          return (
            <Row
              key={key}
              selected={openKey === key}
              onOpen={() => onOpen({ kind: "instructions", part: value })}
            >
              <PartIcon library={library} value={value} />
              <span dir="auto" className="min-w-0 truncate">
                {partLabel(value, computers, m)}
              </span>
              {unsaved(value) ? <UnsavedDot /> : null}
              <span className="ms-auto flex shrink-0 items-center">
                <Mark mark={itemMark(key, problems, false)} />
              </span>
            </Row>
          );
        })}
      </ul>
    </section>
  );
}

function DeletedGroup({
  library,
  onOpenSkill,
}: {
  readonly library: OpenLibrary;
  readonly onOpenSkill: (id: SkillId) => void;
}) {
  const gt = useGT();
  const ago = useAgo();
  const change = useSkillChange();
  const { pending, busy, run } = usePending();
  const [shown, setShown] = useState(false);
  const [replacing, setReplacing] = useState<DeletedSkill | null>(null);
  const { environmentId, state, canChange } = library;
  if (state.deleted.length === 0) return null;
  const restore = async (entry: DeletedSkill) => {
    const outcome = await run(entry.revisionId, () =>
      change(environmentId, { kind: "restore", revisionId: entry.revisionId }),
    );
    setReplacing(null);
    if (!outcome.ok) {
      failureToast(gt`Could not restore ${{ skill: entry.name }}`, outcome.message);
    } else if (outcome.value.id !== undefined) onOpenSkill(outcome.value.id);
  };
  const ask = (entry: DeletedSkill) => {
    const taken =
      entry.replacedAt !== undefined &&
      state.skills.some((skill) => skill.itemId !== null && skill.name === entry.name);
    if (taken) setReplacing(entry);
    else void restore(entry);
  };
  return (
    <section>
      <Button
        size="xs"
        variant="ghost-muted"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? <ChevronDownIcon /> : <ChevronRightIcon className="rtl:-scale-x-100" />}
        {gt`Recently deleted (${{ count: state.deleted.length }})`}
      </Button>
      {shown ? (
        <ul>
          {state.deleted.map((entry) => (
            <li
              key={entry.revisionId}
              className="flex min-h-10 items-center gap-2 py-1 ps-2 pe-1 text-sm text-muted-foreground"
            >
              <span className="min-w-0 flex-1">
                <span dir="ltr" className="block truncate text-start">
                  {entry.name}
                </span>
                <span className="line-clamp-2 text-xs wrap-anywhere">
                  {entry.replacedAt === undefined
                    ? gt`Deleted: ${{ when: ago(entry.deletedAt) }}`
                    : gt`Replaced copy from ${{ folder: entry.replacedAt }}`}
                </span>
              </span>
              {canChange ? (
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => ask(entry)}>
                  {pending === entry.revisionId ? <Spinner size="xs" /> : null}
                  <T>Restore</T>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ConfirmDialog
        open={replacing !== null}
        title={gt`Replace the ${{ skill: replacing?.name ?? "" }} you have now?`}
        description={<T>Your library already has this skill. That version stays in its History.</T>}
        confirm={<T>Restore this copy</T>}
        pending={busy}
        onConfirm={() => {
          if (replacing !== null) void restore(replacing);
        }}
        onClose={() => setReplacing(null)}
      />
    </section>
  );
}

export function SkillsList({
  library,
  store,
  open,
  picker,
  onOpen,
  onOpenSkill,
  onAdd,
  query,
  onQueryChange,
}: {
  readonly library: OpenLibrary;
  readonly store: DraftStore;
  readonly open: OpenItem | null;
  readonly picker: ReactNode;
  readonly onOpen: (item: OpenItem) => void;
  readonly onOpenSkill: (id: SkillId) => void;
  readonly onAdd: (dialog: AddDialog) => void;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [sort, setSort] = useState<SkillSort>("name");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const { state, uses, problems, computers, canChange } = library;
  const needle = query.trim().toLowerCase();
  const shown = visibleSkills(state.skills, { query, sort, unusedOnly, uses });
  const own = shown.filter((skill) => skill.itemId !== null);
  const outside = shown.filter((skill) => skill.itemId === null);
  const all = state.skills.filter((skill) => skill.itemId !== null);
  const unused = unusedSkillCount(all, uses);
  const lost = orphanConflicts(state);
  const formatNumber = new Intl.NumberFormat(library.locale);
  const isOpen = (skill: LibrarySkill) =>
    open?.kind === "skill" && (open.key === skillKey(skill) || open.key === skill.id);
  const isDirty = (skill: LibrarySkill) => {
    const prefix = skillDraftPrefix(library, skill);
    return Object.entries(store.drafts).some(
      ([key, draft]) => key.startsWith(prefix) && isUnsaved(draft),
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {picker}
      <div className="flex shrink-0 items-center gap-1.5 p-3 pb-2">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            size="sm"
            aria-label={gt`Search skills`}
            placeholder={gt({ context: "placeholder of a search field" })`Search`}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </InputGroup>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost" aria-label={gt`Sort and filter`} />}
          >
            <ListFilterIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuGroup>
              <MenuGroupLabel>
                <T>Sort by</T>
              </MenuGroupLabel>
              <MenuRadioGroup value={sort} onValueChange={(value: SkillSort) => setSort(value)}>
                <MenuRadioItem value="name">
                  <T>Name</T>
                </MenuRadioItem>
                <MenuRadioItem value="edited">
                  <T>Recently edited</T>
                </MenuRadioItem>
                <MenuRadioItem value="used">
                  <T>Most used</T>
                </MenuRadioItem>
                <MenuRadioItem value="longest">
                  <T>Longest</T>
                </MenuRadioItem>
              </MenuRadioGroup>
            </MenuGroup>
            <MenuSeparator />
            <MenuCheckboxItem
              checked={unusedOnly}
              disabled={uses === null}
              onCheckedChange={setUnusedOnly}
            >
              {gt`Unused in 30 days (${{ count: unused }})`}
            </MenuCheckboxItem>
          </MenuPopup>
        </Menu>
        {canChange ? (
          <Menu>
            <MenuTrigger render={<Button size="sm" variant="outline" />}>
              <PlusIcon />
              <T context="button, adds a skill">Add</T>
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => onAdd("new")}>
                <SquarePenIcon />
                <T>New skill</T>
              </MenuItem>
              <MenuItem onClick={() => onAdd("repo")}>
                <FolderGit2Icon />
                <T>From a repo</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
      </div>
      {canChange ? null : (
        <p className="px-5 pb-2 text-xs text-muted-foreground">
          <T>You can look but not change. This connection can't manage agents on this computer.</T>
        </p>
      )}
      <ScrollArea radius="none">
        <nav aria-label={gt`Library`} className="space-y-3 px-2 pb-3">
          <InstructionsGroup
            library={library}
            store={store}
            open={open}
            needle={needle}
            onOpen={onOpen}
          />
          {lost.length > 0 ? (
            <section>
              <GroupHeader title={<T>Needs a choice</T>} />
              <ul>
                {lost.map((conflict) => (
                  <Row
                    key={conflict.id}
                    selected={open?.kind === "conflict" && open.id === conflict.id}
                    onOpen={() => onOpen({ kind: "conflict", id: conflict.id })}
                  >
                    <span dir="ltr" className="min-w-0 truncate">
                      {itemLabel(conflict, computers, m)}
                    </span>
                    <span className="ms-auto flex shrink-0">
                      <Mark mark="conflict" />
                    </span>
                  </Row>
                ))}
              </ul>
            </section>
          ) : null}
          <section>
            <GroupHeader
              title={
                unusedOnly
                  ? gt`Unused skills (${{ count: own.length }})`
                  : gt`Skills (${{ count: own.length }})`
              }
            >
              {unusedOnly ? (
                <Button size="micro" variant="ghost-muted" onClick={() => setUnusedOnly(false)}>
                  <XIcon />
                  <T>Show all</T>
                </Button>
              ) : own.length === 0 ? null : sort === "longest" ? (
                <span className="pe-1">
                  <T>Words</T>
                </span>
              ) : uses === null ? null : (
                <span className="pe-1">
                  <T>Uses, 30 days</T>
                </span>
              )}
            </GroupHeader>
            <ul>
              {own.map((skill) => (
                <Row
                  key={skill.id}
                  selected={isOpen(skill)}
                  onOpen={() => onOpen({ kind: "skill", key: skillKey(skill) })}
                >
                  <span dir="ltr" className="min-w-0 truncate">
                    {skill.name}
                  </span>
                  {isDirty(skill) ? <UnsavedDot /> : null}
                  <span className="ms-auto flex shrink-0 items-center gap-2">
                    <Mark mark={itemMark(skill.itemId, problems, skill.sameNameIds.length > 0)} />
                    {sort !== "longest" && uses === null ? null : (
                      <span className="min-w-6 text-end text-xs text-muted-foreground tabular-nums">
                        {formatNumber.format(
                          sort === "longest"
                            ? skill.words
                            : (usesOf(uses, skill.name)?.usesLast30Days ?? 0),
                        )}
                      </span>
                    )}
                  </span>
                </Row>
              ))}
            </ul>
            {own.length === 0 ? (
              <div className="space-y-2 px-2 py-2 text-xs text-muted-foreground">
                <p>
                  {needle !== "" ? (
                    <T>No skill matches your search.</T>
                  ) : unusedOnly ? (
                    <T>Every skill was used in the last 30 days.</T>
                  ) : (
                    <T>No skills yet. Make one, or add some from a repo.</T>
                  )}
                </p>
                {needle === "" ? null : (
                  <Button size="xs" variant="outline" onClick={() => onQueryChange("")}>
                    <T>Clear search</T>
                  </Button>
                )}
              </div>
            ) : null}
          </section>
          {outside.length > 0 ? (
            <section>
              <GroupHeader title={gt`Not in your library (${{ count: outside.length }})`} />
              <ul>
                {outside.map((skill) => (
                  <Row
                    key={skill.id}
                    selected={isOpen(skill)}
                    onOpen={() => onOpen({ kind: "skill", key: skillKey(skill) })}
                  >
                    <span className="min-w-0 flex-1 py-1">
                      <span dir="ltr" className="block truncate text-start">
                        {skill.name}
                      </span>
                      <span
                        dir="ltr"
                        className="block truncate text-start text-xs text-muted-foreground"
                      >
                        {skill.folder}
                      </span>
                    </span>
                    <Mark mark={skill.sameNameIds.length > 0 ? "sameName" : null} />
                  </Row>
                ))}
              </ul>
            </section>
          ) : null}
          <DeletedGroup library={library} onOpenSkill={onOpenSkill} />
        </nav>
      </ScrollArea>
      <div className="shrink-0 border-t border-border/60 p-2">
        <AskAgent
          library={library}
          title={gt`What should it do with your library?`}
          promptFor={(request) =>
            askAgentPrompt({ state, request, skill: null, instructionsPath: null })
          }
          trigger={
            <button type="button" className={cn(ROW_CLASS, "w-full")}>
              <BotIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate">
                <T>Ask an agent about your library</T>
              </span>
            </button>
          }
        />
        <ul>
          <Row selected={open?.kind === "computers"} onOpen={() => onOpen({ kind: "computers" })}>
            <MonitorSmartphoneIcon
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="shrink-0">
              <T>Computers</T>
            </span>
            <span className="ms-auto min-w-0 truncate text-xs text-muted-foreground">
              {m(computersSummary(state))}
            </span>
          </Row>
        </ul>
      </div>
    </div>
  );
}
