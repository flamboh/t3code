import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as SkillUsage from "./SkillUsage.ts";

const TestLayer = Layer.unwrap(
  Effect.gen(function* () {
    const { join } = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const folder = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-skill-usage-" });
    return NodeSqliteClient.layer({ filename: join(folder, "history.sqlite") });
  }),
).pipe(
  Layer.merge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-skill-usage-state-" })),
  Layer.provideMerge(NodeServices.layer),
);

const readUsage = SkillUsage.SkillUsage.pipe(
  Effect.flatMap((usage) => usage.read),
  Effect.provide(SkillUsage.layer),
);

it.effect("counts each skill use once across restarts, deletions and renumbered rows", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* TestClock.setTime(Date.UTC(2026, 11, 20));
    yield* sql`CREATE TABLE orchestration_v2_projection_turn_items (
      turn_item_id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL,
      updated_at TEXT NOT NULL, payload_json TEXT NOT NULL)`;
    const put = (id: string, type: string, at: string, payload: object, status = "completed") =>
      sql`INSERT INTO orchestration_v2_projection_turn_items
        VALUES (${id}, ${type}, ${status}, ${at}, ${JSON.stringify({ ...payload, startedAt: at })})
        ON CONFLICT (turn_item_id) DO UPDATE SET
          status = excluded.status, payload_json = excluded.payload_json`;
    const skill = (input: unknown) => ({ toolName: "Skill", input });
    const old = "2026-09-01T10:00:00.000Z";
    const recent = "2026-12-19T10:00:00.000Z";

    yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4500)
      INSERT INTO orchestration_v2_projection_turn_items
      SELECT 'filler:' || i, 'assistant_message', 'completed', ${old}, '{}' FROM n`;
    yield* put("object", "dynamic_tool", old, skill({ skill: "review" }));
    yield* put("text", "dynamic_tool", recent, skill('{"skill":"review"}'));
    yield* put("other", "dynamic_tool", recent, { toolName: "Read", input: { skill: "review" } });
    yield* put("streaming", "dynamic_tool", recent, skill({}), "running");
    yield* put("codex", "command_execution", recent, {
      input:
        "/bin/zsh -lc 'cat /h/.agents/skills/notes/SKILL.md && sed -n 1,9p /h/.agents/skills/notes/SKILL.md'",
    });
    yield* put("edit", "command_execution", recent, {
      input: "cat > /h/.agents/skills/notes/SKILL.md; rm /h/.agents/skills/notes/SKILL.md",
    });

    const first = yield* readUsage;
    assert.deepEqual(first, {
      since: old,
      skills: [
        { name: "review", uses: 2, usesLast30Days: 1, lastUsedAt: recent },
        { name: "notes", uses: 1, usesLast30Days: 1, lastUsedAt: recent },
      ],
    });

    yield* put("streaming", "dynamic_tool", recent, skill({ skill: "notes" }));
    yield* sql`DELETE FROM orchestration_v2_projection_turn_items
      WHERE turn_item_id LIKE 'filler:%' OR turn_item_id = 'object'`;
    yield* sql`VACUUM`;
    yield* put("after", "dynamic_tool", recent, skill({ skill: "review" }));

    const second = yield* readUsage;
    assert.deepEqual(
      second.skills.map(({ name, uses }) => [name, uses]),
      [
        ["review", 3],
        ["notes", 2],
      ],
    );
    assert.deepEqual(yield* readUsage, second);
  }).pipe(Effect.provide(TestLayer)),
);
