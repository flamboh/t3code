import { formatConjunctionList } from "@t3tools/client-runtime/list-format";
import {
  type ComputerProblem,
  itemLabel,
  otherComputers,
  problemText,
} from "@t3tools/client-runtime/skill-library";
import type {
  EnvironmentId,
  SkillsChangeInput,
  SkillSyncComputer,
  SkillSyncState,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ChevronLeftIcon, EllipsisIcon, HouseIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { ConfirmDialog } from "./ConfirmDialog";
import { MachineIcon } from "./DocumentParts";
import { JoinButton } from "./JoinDialog";
import { useFullAccessLinks } from "./useFullAccessLinks";
import {
  failureToast,
  type OpenLibrary,
  useAgo,
  usePending,
  useSkillChange,
} from "./useSkillLibrary";

type HomeSync = Extract<SkillSyncState, { readonly role: "home" }>;
type ComputerSync = Extract<SkillSyncState, { readonly role: "computer" }>;

function useComputerAction() {
  const gt = useGT();
  const change = useSkillChange();
  const { pending, busy, run } = usePending();
  const act = async (environmentId: EnvironmentId, input: SkillsChangeInput, done?: string) => {
    const outcome = await run(input.kind, () => change(environmentId, input));
    if (!outcome.ok) failureToast(gt`That did not work`, outcome.message);
    else if (done !== undefined) toastManager.add({ type: "success", title: done });
    return outcome.ok;
  };
  return { pending, busy, act };
}

function ComputerRow({
  library,
  environmentId,
  label,
  home = false,
  note,
  tone = "quiet",
  actions,
  children,
}: {
  readonly library: OpenLibrary;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly home?: boolean;
  readonly note: ReactNode;
  readonly tone?: "quiet" | "warning";
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <li className="px-3 py-2.5">
      <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1.5">
        <MachineIcon library={library} environmentId={environmentId} />
        <span dir="auto" className="min-w-0 truncate text-sm font-medium">
          {label}
        </span>
        {home ? (
          <Badge variant="secondary">
            <T context="the computer that holds the library">Home</T>
          </Badge>
        ) : null}
        <span
          className={
            tone === "warning" ? "text-xs text-warning-foreground" : "text-xs text-muted-foreground"
          }
        >
          {note}
        </span>
        {actions === undefined ? null : (
          <div className="ms-auto flex items-center gap-1">{actions}</div>
        )}
      </div>
      {children}
    </li>
  );
}

function Problems({
  library,
  environmentId,
  problems,
  onOpenItem,
}: {
  readonly library: OpenLibrary;
  readonly environmentId: EnvironmentId;
  readonly problems: ReadonlyArray<ComputerProblem>;
  readonly onOpenItem: (itemId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { pending, busy, act } = useComputerAction();
  const [replacing, setReplacing] = useState<ComputerProblem | null>(null);
  if (problems.length === 0) return null;
  const machine = library.machines.find((entry) => entry.environmentId === environmentId);
  const reachable = machine?.connected === true && machine.supported && machine.canChange;
  const nameOf = (problem: ComputerProblem) => itemLabel(problem, library.computers, m);
  return (
    <ul className="mt-2 space-y-2 border-s border-border ps-3">
      {problems.map((problem) => (
        <li
          key={problem.itemId}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
        >
          <div className="min-w-0 flex-1 basis-48">
            <p className="wrap-anywhere">
              <bdi className="font-medium text-foreground">{nameOf(problem)}</bdi>:{" "}
              {m(problemText(problem))}
            </p>
            {problem.reason === undefined ? null : (
              <p className="wrap-anywhere">{problem.reason}</p>
            )}
          </div>
          {problem.state === "conflict" && library.state.sync.role === "home" ? (
            <Button size="xs" variant="outline" onClick={() => onOpenItem(problem.itemId)}>
              <T>Choose a version</T>
            </Button>
          ) : problem.state === "blocked" ? (
            reachable ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => setReplacing(problem)}
              >
                <T>Replace its copy</T>
              </Button>
            ) : (
              <span>
                <T>Connect to this computer to replace its copy.</T>
              </span>
            )
          ) : null}
        </li>
      ))}
      <ConfirmDialog
        open={replacing !== null}
        title={
          replacing === null
            ? ""
            : gt`Replace ${{ name: nameOf(replacing) }} on ${{ computer: replacing.computer }}?`
        }
        description={
          <T>The copy there moves to Recently deleted on that computer, or stays in History.</T>
        }
        confirm={<T>Replace its copy</T>}
        pending={pending === "replaceBlocked"}
        onConfirm={() => {
          if (replacing === null) return;
          void act(environmentId, { kind: "replaceBlocked", itemId: replacing.itemId }).then(() =>
            setReplacing(null),
          );
        }}
        onClose={() => setReplacing(null)}
      />
    </ul>
  );
}

function MoveHomeDialog({
  library,
  sync,
  target,
  onClose,
}: {
  readonly library: OpenLibrary;
  readonly sync: HomeSync;
  readonly target: SkillSyncComputer;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const change = useSkillChange();
  const { busy, run } = usePending();
  const [failure, setFailure] = useState<string | null>(null);
  const home = library.state.computer;
  const others = sync.computers.filter(
    (computer) => computer.environmentId !== target.environmentId,
  );
  const isConnected = (environmentId: EnvironmentId) =>
    library.machines.some((entry) => entry.environmentId === environmentId && entry.connected);
  const here = others.filter((computer) => isConnected(computer.environmentId));
  const away = others.filter((computer) => !isConnected(computer.environmentId));
  const links = useFullAccessLinks(
    [library.environmentId, ...here.map((computer) => computer.environmentId)],
    target.environmentId,
  );
  const nameOf = (environmentId: EnvironmentId) =>
    library.computers.find((entry) => entry.environmentId === environmentId)?.label ?? "";
  const list = (names: ReadonlyArray<string>) => formatConjunctionList(names, library.locale, m);
  const move = () =>
    run("move", async () => {
      setFailure(null);
      const notLinked: Array<string> = [];
      for (const source of links.unlinked) {
        const problem = await links.linkFrom(source);
        if (problem === null) continue;
        if (source === library.environmentId) {
          setFailure(problem);
          return;
        }
        notLinked.push(nameOf(source));
      }
      const outcome = await change(target.environmentId, { kind: "takeOverHome" });
      if (!outcome.ok) {
        setFailure(outcome.message);
        return;
      }
      toastManager.add({
        type: "success",
        title: gt`${{ computer: target.label }} is now the home computer`,
        ...(notLinked.length === 0
          ? {}
          : {
              description: gt`Could not link: ${{ computers: list(notLinked) }}. Open Skills there and link again.`,
            }),
      });
      onClose();
    });
  return (
    <ConfirmDialog
      open
      title={gt`Make ${{ computer: target.label }} the home computer?`}
      description={gt`The library moves to ${{ computer: target.label }}. ${{ home }} and your other computers then follow it.`}
      confirm={links.unlinked.length > 0 ? <T>Link and move</T> : <T>Move the library</T>}
      pending={busy}
      disabled={links.loading}
      onConfirm={() => void move()}
      onClose={onClose}
    >
      {links.unlinked.length > 0 && !links.loading ? (
        <p>
          {gt`This gives ${{ computers: list(links.unlinked.map(nameOf)) }} full access to ${{ computer: target.label }}: agents there can read files and run commands on it.`}
        </p>
      ) : null}
      {away.length > 0 ? (
        <p>
          {gt`Not connected now: ${{ computers: list(away.map((computer) => computer.label)) }}. Link them to ${{ computer: target.label }} again later.`}
        </p>
      ) : null}
      {failure === null ? null : (
        <p role="alert" className="text-destructive-foreground wrap-anywhere">
          {failure}
        </p>
      )}
    </ConfirmDialog>
  );
}

function JoinedComputer({
  library,
  sync,
  computer,
  onOpenItem,
}: {
  readonly library: OpenLibrary;
  readonly sync: HomeSync;
  readonly computer: SkillSyncComputer;
  readonly onOpenItem: (itemId: string) => void;
}) {
  const gt = useGT();
  const ago = useAgo();
  const { pending, busy, act } = useComputerAction();
  const [dialog, setDialog] = useState<"remove" | "move" | null>(null);
  const { environmentId } = computer;
  const machine = library.machines.find((entry) => entry.environmentId === environmentId);
  const reachable = machine?.connected === true && machine.supported && machine.canChange;
  const label = machine?.label ?? computer.label;
  const problems = library.problems.filter((problem) => problem.environmentId === environmentId);
  const attention =
    computer.error !== null || problems.some((problem) => problem.state !== "waiting");
  const note = attention
    ? gt`Needs you`
    : !computer.online
      ? computer.lastSeenAt === null
        ? gt`Offline`
        : gt`Offline. Last seen: ${{ when: ago(computer.lastSeenAt) }}`
      : problems.length > 0
        ? gt`Online, getting changes`
        : gt`Up to date`;
  return (
    <ComputerRow
      library={library}
      environmentId={environmentId}
      label={label}
      note={note}
      tone={attention ? "warning" : "quiet"}
      actions={
        library.canChange ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  disabled={busy}
                  aria-label={gt`Actions for ${{ computer: label }}`}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem
                disabled={!reachable}
                onClick={() => void act(environmentId, { kind: "syncNow" })}
              >
                <RefreshCwIcon />
                <T>Sync now</T>
              </MenuItem>
              <MenuItem disabled={!reachable} onClick={() => setDialog("move")}>
                <HouseIcon />
                <T>Make this the home computer</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={() => setDialog("remove")}>
                <Trash2Icon />
                <T>Remove from library</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : undefined
      }
    >
      {computer.error === null ? null : (
        <p className="mt-1 text-xs text-warning-foreground wrap-anywhere">{computer.error}</p>
      )}
      <Problems
        library={library}
        environmentId={environmentId}
        problems={problems}
        onOpenItem={onOpenItem}
      />
      <ConfirmDialog
        open={dialog === "remove"}
        title={gt`Remove ${{ computer: label }} from the library?`}
        description={<T>It keeps the skills it has now, but no longer gets or sends changes.</T>}
        confirm={<T>Remove</T>}
        destructive
        pending={pending === "forgetComputer"}
        onConfirm={() =>
          void act(library.environmentId, { kind: "forgetComputer", environmentId }).then(() =>
            setDialog(null),
          )
        }
        onClose={() => setDialog(null)}
      />
      {dialog === "move" ? (
        <MoveHomeDialog
          library={library}
          sync={sync}
          target={{ ...computer, label }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </ComputerRow>
  );
}

function FollowNewHome({
  library,
  movedTo,
}: {
  readonly library: OpenLibrary;
  readonly movedTo: NonNullable<ComputerSync["movedTo"]>;
}) {
  const gt = useGT();
  const change = useSkillChange();
  const { busy, run } = usePending();
  const links = useFullAccessLinks([library.environmentId], movedTo.environmentId);
  const [failure, setFailure] = useState<string | null>(null);
  const follow = () =>
    run("follow", async () => {
      setFailure(null);
      const problem =
        links.unlinked.length === 0 ? null : await links.linkFrom(library.environmentId);
      if (problem !== null) {
        setFailure(problem);
        return;
      }
      const outcome = await change(library.environmentId, { kind: "syncNow" });
      if (!outcome.ok) setFailure(outcome.message);
    });
  return (
    <Alert variant="warning">
      <HouseIcon aria-hidden />
      <AlertTitle>{gt`The library moved to ${{ computer: movedTo.label }}`}</AlertTitle>
      <AlertDescription>
        <p>
          {gt`Link this computer to ${{ computer: movedTo.label }} to keep syncing. The link gives ${{ self: library.state.computer }} full access to it: agents here can read files and run commands there.`}
        </p>
        {failure === null ? null : <p className="wrap-anywhere">{failure}</p>}
      </AlertDescription>
      {library.canChange ? (
        <AlertAction>
          <Button
            size="xs"
            variant="outline"
            disabled={busy || links.loading}
            onClick={() => void follow()}
          >
            {busy ? <Spinner size="xs" /> : null}
            {gt`Link to ${{ computer: movedTo.label }}`}
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  );
}

function ComputerSection({
  library,
  sync,
  onOpenItem,
}: {
  readonly library: OpenLibrary;
  readonly sync: ComputerSync;
  readonly onOpenItem: (itemId: string) => void;
}) {
  const gt = useGT();
  const ago = useAgo();
  const { pending, busy, act } = useComputerAction();
  const [leaving, setLeaving] = useState(false);
  const { environmentId, state, canChange, problems } = library;
  const home = sync.home.label;
  const connection = {
    connecting: gt`Connecting…`,
    online: gt`Connected`,
    offline: gt`Offline`,
    failed: gt`Can't sync`,
  }[sync.connection];
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {gt`Your library lives on ${{ home }}. ${{ computer: state.computer }} follows it, and edits here go there. Open T3 Code on ${{ home }}, or connect to it here, to manage all computers.`}
      </p>
      {sync.movedTo === null ? null : <FollowNewHome library={library} movedTo={sync.movedTo} />}
      <ul className="divide-y divide-border/60 rounded-lg border border-border">
        <ComputerRow
          library={library}
          environmentId={sync.home.environmentId}
          label={home}
          home
          note={connection}
          tone={sync.connection === "failed" ? "warning" : "quiet"}
        >
          {sync.error === null || sync.movedTo !== null ? null : (
            <p className="mt-1 text-xs text-warning-foreground wrap-anywhere">{sync.error}</p>
          )}
        </ComputerRow>
        <ComputerRow
          library={library}
          environmentId={environmentId}
          label={state.computer}
          note={
            sync.lastSyncedAt === null
              ? gt`Not synced yet`
              : gt`Last synced: ${{ when: ago(sync.lastSyncedAt) }}`
          }
          actions={
            canChange ? (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void act(environmentId, { kind: "syncNow" })}
                >
                  {pending === "syncNow" ? <Spinner size="xs" /> : <RefreshCwIcon />}
                  <T>Sync now</T>
                </Button>
                <Button
                  size="xs"
                  variant="ghost-destructive"
                  disabled={busy}
                  onClick={() => setLeaving(true)}
                >
                  <T context="button, stops syncing with this library">Leave</T>
                </Button>
              </>
            ) : undefined
          }
        >
          <Problems
            library={library}
            environmentId={environmentId}
            problems={problems}
            onOpenItem={onOpenItem}
          />
        </ComputerRow>
      </ul>
      <ConfirmDialog
        open={leaving}
        title={gt`Stop following ${{ home }}?`}
        description={
          <T>This computer keeps the skills it has now, but no longer gets or sends changes.</T>
        }
        confirm={<T context="button, stops syncing with this library">Leave</T>}
        destructive
        pending={pending === "leave"}
        onConfirm={() => void act(environmentId, { kind: "leave" }).then(() => setLeaving(false))}
        onClose={() => setLeaving(false)}
      />
    </>
  );
}

function HomeSection({
  library,
  sync,
  onOpenItem,
}: {
  readonly library: OpenLibrary;
  readonly sync: HomeSync;
  readonly onOpenItem: (itemId: string) => void;
}) {
  const gt = useGT();
  const { pending, busy, act } = useComputerAction();
  const { environmentId, state, canChange } = library;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {gt`Your library lives on ${{ computer: state.computer }}. The others follow it, and an edit on any of them reaches all.`}
      </p>
      <ul className="divide-y divide-border/60 rounded-lg border border-border">
        <ComputerRow
          library={library}
          environmentId={environmentId}
          label={state.computer}
          home
          note={sync.computers.length === 0 ? <T>No other computer yet</T> : <T>Has the library</T>}
          actions={
            canChange && sync.computers.length === 0 ? (
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={busy}
                onClick={() => void act(environmentId, { kind: "leave" })}
              >
                {pending === "leave" ? <Spinner size="xs" /> : null}
                <T>Stop being home</T>
              </Button>
            ) : undefined
          }
        />
        {sync.computers.map((computer) => (
          <JoinedComputer
            key={computer.environmentId}
            library={library}
            sync={sync}
            computer={computer}
            onOpenItem={onOpenItem}
          />
        ))}
      </ul>
    </>
  );
}

function OffSection({
  library,
  notice,
}: {
  readonly library: OpenLibrary;
  readonly notice: string | null;
}) {
  const gt = useGT();
  const { pending, busy, act } = useComputerAction();
  const { environmentId, state, canChange } = library;
  return (
    <>
      {notice === null ? null : (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      <div className="space-y-3 rounded-lg border border-border p-4">
        <p className="text-sm">
          <T>
            Use the same skills and instructions on all your computers. One computer, the home
            computer, keeps the library, and the others follow it.
          </T>
        </p>
        {canChange ? (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void act(environmentId, { kind: "becomeHome" })}
          >
            {pending === "becomeHome" ? <Spinner size="sm" /> : <HouseIcon />}
            {gt`Make ${{ computer: state.computer }} the home computer`}
          </Button>
        ) : null}
        <p className="text-xs text-muted-foreground">
          <T>Pick one that is often on. You can move the library later.</T>
        </p>
      </div>
    </>
  );
}

function Others({ library }: { readonly library: OpenLibrary }) {
  const gt = useGT();
  const { busy, act } = useComputerAction();
  const others = otherComputers(library.state, library.machines);
  if (others.length === 0) return null;
  const canChange = (environmentId: EnvironmentId) =>
    library.machines.some((entry) => entry.environmentId === environmentId && entry.canChange);
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-medium">
        <T>Other computers</T>
      </h3>
      <ul className="divide-y divide-border/60 rounded-lg border border-border">
        {others.map(({ environmentId, label, kind, state, error }) => {
          const sync = state?.sync;
          const note =
            kind === "tooOld"
              ? gt`Needs a newer T3 Code`
              : kind === "unreadable"
                ? (error ?? gt`Reading its skills…`)
                : sync?.role === "computer"
                  ? gt`Follows ${{ computer: sync.home.label }}`
                  : sync?.role === "home"
                    ? gt`Has its own library`
                    : (sync?.notice ?? gt`Not synced`);
          return (
            <ComputerRow
              key={environmentId}
              library={library}
              environmentId={environmentId}
              label={label}
              note={note}
              actions={
                !canChange(environmentId) ? undefined : kind === "canJoin" ? (
                  <JoinButton library={library} environmentId={environmentId} computer={label} />
                ) : kind === "canBeHome" ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void act(environmentId, { kind: "becomeHome" })}
                  >
                    <T>Make home</T>
                  </Button>
                ) : undefined
              }
            />
          );
        })}
      </ul>
    </section>
  );
}

export function ComputersView({
  library,
  onOpenItem,
  onBack,
}: {
  readonly library: OpenLibrary;
  readonly onOpenItem: (itemId: string) => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const { sync } = library.state;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="border-b border-border/60 px-3 py-2 @2xl/library:hidden">
        <Button size="icon-sm" variant="ghost" aria-label={gt`Back to the list`} onClick={onBack}>
          <ChevronLeftIcon className="rtl:-scale-x-100" />
        </Button>
      </div>
      <ScrollArea radius="none" focusRing={false}>
        <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5 @2xl/library:px-8">
          <h2 className="text-xl font-semibold">
            <T>Computers</T>
          </h2>
          {sync.role === "off" ? (
            <OffSection library={library} notice={sync.notice} />
          ) : sync.role === "home" ? (
            <HomeSection library={library} sync={sync} onOpenItem={onOpenItem} />
          ) : (
            <ComputerSection library={library} sync={sync} onOpenItem={onOpenItem} />
          )}
          <Others library={library} />
        </div>
      </ScrollArea>
    </div>
  );
}
