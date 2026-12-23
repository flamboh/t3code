import {
  BotIcon,
  CornerDownLeftIcon,
  FileTextIcon,
  GitBranchIcon,
  PlusIcon,
  ScrollTextIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";

import { cn } from "../../../../lib/utils";
import { Badge } from "../../../ui/badge";
import { Button } from "../../../ui/button";
import { Checkbox } from "../../../ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../../ui/input-group";
import {
  countOf,
  instructionParts,
  joinNames,
  parseRepo,
  partName,
  viewKey,
  viewName,
  type ChangesActions,
  type ChangesView,
} from "./ChangesModel";
import { SAMPLE_REPO, SAMPLE_REPO_SKILLS, type SampleLibrary } from "./sampleLibrary";

interface FieldItem {
  readonly key: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: string;
  readonly run: () => void;
}

const skillRank = (name: string, description: string, search: string) =>
  name === search
    ? 0
    : name.startsWith(search)
      ? 1
      : name.includes(search)
        ? 2
        : description.toLowerCase().includes(search)
          ? 3
          : 4;

export function ChangesField({
  library,
  view,
  query,
  onQueryChange,
  inputRef,
  actions,
}: {
  readonly library: SampleLibrary;
  readonly view: ChangesView | null;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly actions: ChangesActions;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const trimmed = query.trim();
  const search = trimmed.toLowerCase();
  const repo = parseRepo(trimmed);

  const finish = (run: () => void) => {
    setOpen(false);
    setActive(-1);
    onQueryChange("");
    run();
  };

  const skillItem = (skill: SampleLibrary["skills"][number]): FieldItem => ({
    key: `skill:${skill.id}`,
    icon: <FileTextIcon />,
    title: skill.name,
    detail: skill.description,
    run: () => finish(() => actions.open({ kind: "skill", id: skill.id })),
  });

  const instructionItems = instructionParts(library).map((part): FieldItem => {
    const target: ChangesView = { kind: "instructions", part };
    return {
      key: viewKey(target),
      icon: <ScrollTextIcon />,
      title: `Instructions for ${partName(library, part)}`,
      detail:
        part.kind === "shared" ? "AGENTS.md for every agent" : `Only on ${partName(library, part)}`,
      run: () => finish(() => actions.open(target)),
    };
  });

  const items: Array<FieldItem> = [];
  if (search === "") {
    if (view === null) {
      items.push(
        ...library.skills
          .toSorted((a, b) => b.usesLast30Days - a.usesLast30Days)
          .slice(0, 3)
          .map(skillItem),
        ...instructionItems.slice(0, 1 + library.computers.length),
        {
          key: "repo",
          icon: <GitBranchIcon />,
          title: `Add skills from ${SAMPLE_REPO}`,
          detail: "Or paste any GitHub link",
          run: () => {
            onQueryChange(SAMPLE_REPO);
            setOpen(false);
          },
        },
      );
    }
  } else if (repo === null) {
    items.push(
      ...library.skills
        .map((skill) => ({ skill, rank: skillRank(skill.name, skill.description, search) }))
        .filter(({ rank }) => rank < 4)
        .toSorted((a, b) => a.rank - b.rank)
        .slice(0, 6)
        .map(({ skill }) => skillItem(skill)),
      ...instructionItems.filter((item) =>
        `${item.title} agents.md`.toLowerCase().includes(search),
      ),
    );
    const name = search.replace(/[^a-z0-9-]/g, "");
    if (name === search && !library.skills.some((skill) => skill.id === name)) {
      items.push({
        key: "create",
        icon: <PlusIcon />,
        title: `Create a skill named ${name}`,
        detail: "Start with an empty SKILL.md",
        run: () => finish(() => actions.create(name)),
      });
    }
    items.push({
      key: "ask",
      icon: <BotIcon />,
      title: `Ask an agent: "${trimmed}"`,
      detail: view ? `About ${viewName(library, view)}` : "Runs on your home computer",
      run: () => finish(() => actions.ask(trimmed)),
    });
  }

  const showList = open && items.length > 0;
  const current = Math.min(active, items.length - 1);
  const optionId = (index: number) => `${listId}-${index}`;

  const move = (event: KeyboardEvent<HTMLInputElement>, step: number) => {
    event.preventDefault();
    if (items.length === 0) return;
    const next = !showList
      ? 0
      : current < 0
        ? step > 0
          ? 0
          : items.length - 1
        : (current + step + items.length) % items.length;
    setOpen(true);
    setActive(next);
    event.currentTarget.ownerDocument
      .getElementById(optionId(next))
      ?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") move(event, 1);
    else if (event.key === "ArrowUp") move(event, -1);
    else if (event.key === "Enter" && showList && current >= 0) {
      event.preventDefault();
      items[current]?.run();
    } else if (event.key === "Escape" && (showList || query !== "")) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
      onQueryChange("");
    }
  };

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <InputGroup size="lg">
        <InputGroupAddon>
          <SearchIcon aria-hidden />
          {view ? (
            <span className="flex">
              <Badge variant="outline">
                <span className="max-w-32 truncate sm:max-w-56">{viewName(library, view)}</span>
              </Badge>
            </span>
          ) : null}
        </InputGroupAddon>
        <InputGroupInput
          ref={inputRef}
          size="lg"
          role="combobox"
          aria-label="Open a skill, add from GitHub, or ask an agent"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && current >= 0 ? optionId(current) : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={
            view ? "Say what an agent should change" : "Skill name, owner/repo, or what to change"
          }
          value={query}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            onQueryChange(event.currentTarget.value);
            setOpen(true);
            setActive(event.currentTarget.value.trim() === "" ? -1 : 0);
          }}
          onKeyDown={onKeyDown}
        />
        {query === "" ? null : (
          <InputGroupAddon align="inline-end">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="Clear"
              onClick={() => {
                onQueryChange("");
                setActive(-1);
                inputRef.current?.focus();
              }}
            >
              <XIcon />
            </Button>
          </InputGroupAddon>
        )}
      </InputGroup>
      {showList ? (
        <div
          id={listId}
          role="listbox"
          aria-label="Results"
          className="dropdown-glass absolute inset-x-0 top-full z-20 mt-1 max-h-96 overflow-y-auto rounded-lg p-1 shadow-lg"
        >
          {items.map((item, index) => (
            <button
              key={item.key}
              id={optionId(index)}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={index === current}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={item.run}
              className={cn(
                "flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5 text-start text-sm sm:min-h-8 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground",
                index === current && "bg-accent text-accent-foreground",
              )}
            >
              {item.icon}
              <span
                dir="auto"
                className={cn(
                  "min-w-0 truncate",
                  item.key === "ask" ? "flex-1" : "max-w-[65%] shrink-0",
                )}
              >
                {item.title}
              </span>
              <span
                dir="auto"
                className={cn(
                  "min-w-0 truncate text-xs text-muted-foreground",
                  item.key === "ask" ? "max-w-[40%] shrink-0" : "flex-1",
                )}
              >
                {item.detail}
              </span>
              {index === current ? <CornerDownLeftIcon aria-hidden /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function RepoSkills({
  library,
  repo,
  onInstall,
  onUseSample,
}: {
  readonly library: SampleLibrary;
  readonly repo: string;
  readonly onInstall: (names: ReadonlyArray<string>) => void;
  readonly onUseSample: () => void;
}) {
  const [selected, setSelected] = useState<ReadonlyArray<string>>([]);
  if (repo.toLowerCase() !== SAMPLE_REPO) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-card/40 px-3 py-2.5 text-sm text-muted-foreground sm:px-4">
        <span className="min-w-0 wrap-anywhere">
          No skills found in {repo}. This sample only knows {SAMPLE_REPO}.
        </span>
        <Button size="sm" variant="outline" onClick={onUseSample}>
          Show {SAMPLE_REPO}
        </Button>
      </div>
    );
  }
  const rows = SAMPLE_REPO_SKILLS.map((item) => {
    const existing = library.skills.find((skill) => skill.id === item.name);
    return { item, added: existing?.source === SAMPLE_REPO, taken: existing !== undefined };
  });
  const free = rows.filter((row) => !row.taken).map((row) => row.item.name);
  const scripted = rows.filter((row) => row.item.scripts && selected.includes(row.item.name));
  const synced = library.computers.filter((computer) => computer.syncEnabled);
  const awake = synced.filter((computer) => computer.online).map((computer) => computer.name);
  const asleep = synced.filter((computer) => !computer.online).map((computer) => computer.name);
  return (
    <section
      aria-label={`Skills in ${SAMPLE_REPO}`}
      className="overflow-hidden rounded-xl border border-border/60 bg-card/40 shadow-xs/5"
    >
      <div className="flex min-h-11 items-center justify-between gap-3 border-b border-border/50 px-3 sm:px-4">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="truncate text-sm font-medium">{SAMPLE_REPO}</h2>
          <span className="shrink-0 text-xs text-muted-foreground">
            {countOf(rows.length, "skill")}
          </span>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setSelected(free)}>
          Select all new
        </Button>
      </div>
      <div className="divide-y divide-border/50">
        {rows.map(({ item, added, taken }) => (
          <label
            key={item.name}
            className={cn(
              "flex items-start gap-3 px-3 py-2 sm:px-4",
              added ? "text-muted-foreground" : "cursor-pointer hover:bg-accent/40",
            )}
          >
            <span className="mt-0.5 flex">
              <Checkbox
                aria-label={item.name}
                checked={selected.includes(item.name)}
                disabled={added}
                onCheckedChange={(checked) =>
                  setSelected(
                    checked
                      ? [...selected, item.name]
                      : selected.filter((name) => name !== item.name),
                  )
                }
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-medium">{item.name}</span>
                {item.scripts ? <Badge variant="warning">Has scripts</Badge> : null}
                {added ? <Badge variant="secondary">Already added</Badge> : null}
                {taken && !added ? <Badge variant="warning">Name taken</Badge> : null}
              </span>
              <span className="block text-xs text-muted-foreground">{item.description}</span>
              {taken && !added && selected.includes(item.name) ? (
                <span className="mt-1 block text-xs text-warning-foreground">
                  This replaces your own {item.name}. Yours moves to Recently deleted.
                </span>
              ) : null}
            </span>
            <span className="shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">
              {countOf(item.files, "file")}
            </span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 px-3 py-2.5 sm:px-4">
        <p className="min-w-48 flex-1 text-xs text-muted-foreground">
          {scripted.length > 0
            ? `Agents can run the scripts in ${joinNames(scripted.map((row) => row.item.name))}. `
            : ""}
          Goes to {joinNames(awake)} now
          {asleep.length > 0 ? `, ${joinNames(asleep)} when it wakes` : ""}.
        </p>
        <Button size="sm" disabled={selected.length === 0} onClick={() => onInstall(selected)}>
          {selected.length === 0 ? "Install" : `Install ${countOf(selected.length, "skill")}`}
        </Button>
      </div>
    </section>
  );
}
