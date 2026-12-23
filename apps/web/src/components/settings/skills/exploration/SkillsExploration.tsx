import { ChangesDirection } from "./ChangesDirection";
import { ComputersDirection } from "./ComputersDirection";
import { LibraryDirection } from "./LibraryDirection";

export type SkillsDirection = "library" | "computers" | "changes";

const DIRECTIONS = {
  library: LibraryDirection,
  computers: ComputersDirection,
  changes: ChangesDirection,
} as const;

export default function SkillsExploration({ direction }: { readonly direction: SkillsDirection }) {
  const Direction = DIRECTIONS[direction];
  return <Direction />;
}
