import { createFileRoute } from "@tanstack/react-router";

import { SkillsPage } from "../components/settings/skills/SkillsPage";

export const Route = createFileRoute("/_chat/settings/skills")({ component: SkillsPage });
