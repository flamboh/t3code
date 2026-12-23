import { lazy, Suspense, useState } from "react";

import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import type { SkillsDirection } from "./exploration/SkillsExploration";
import { SkillsLibrary } from "./SkillsLibrary";

const SkillsExploration = import.meta.env.DEV
  ? lazy(() => import("./exploration/SkillsExploration"))
  : null;

const VIEWS = [
  ["working", "Working version"],
  ["library", "A: Library"],
  ["computers", "B: Computers"],
  ["changes", "C: Changes"],
] as const;

export function SkillsPage() {
  const [view, setView] = useState<"working" | SkillsDirection>("working");
  if (SkillsExploration === null) return <SkillsLibrary />;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-1.5 text-xs text-muted-foreground">
        <ToggleGroup
          value={[view]}
          onValueChange={(value) => {
            const next = VIEWS.find(([id]) => id === value[0]);
            if (next) setView(next[0]);
          }}
        >
          {VIEWS.map(([id, label]) => (
            <Toggle key={id} value={id}>
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
        {view === "working"
          ? null
          : // oxlint-disable-next-line t3code/no-untranslated-copy -- development-only preview, never shipped
            "Made-up sample data. Nothing here touches your files."}
      </div>
      {view === "working" ? (
        <SkillsLibrary />
      ) : (
        <Suspense fallback={null}>
          <SkillsExploration direction={view} />
        </Suspense>
      )}
    </div>
  );
}
