import { createFileRoute } from "@tanstack/react-router";

import { SkillsLibrary } from "../components/settings/skills/SkillsLibrary";

export const Route = createFileRoute("/_chat/settings/skills")({ component: SkillsLibrary });
