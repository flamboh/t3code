import type { SkillsUsageResult } from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";

export class SkillUsage extends Context.Service<
  SkillUsage,
  { readonly read: Effect.Effect<SkillsUsageResult> }
>()("t3/skills/SkillUsage") {}

const StoredUsage = Schema.Struct({
  version: Schema.Literal(1),
  cursor: Schema.Number,
  anchor: Schema.NullOr(Schema.String),
  since: Schema.NullOr(Schema.String),
  unfinished: Schema.Array(Schema.String),
  skills: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      lastUsedAt: Schema.String,
      days: Schema.Record(Schema.String, Schema.Number),
    }),
  ),
});
const StoredUsageJson = Schema.fromJsonString(StoredUsage);
const decodeStored = Schema.decodeUnknownOption(StoredUsageJson);
const encodeStored = Schema.encodeEffect(StoredUsageJson);
const decodeSkillInput = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ skill: Schema.String })),
);

const WINDOW_ROWS = 200;
const WINDOWS_PER_SAVE = 250;
const MAX_UNFINISHED = 200;
const READ_WAIT = "1 second";
const RECENT_DAYS = 30;

interface ItemRow {
  readonly id: string;
  readonly type: "dynamic_tool" | "command_execution";
  readonly status: string;
  readonly input: string | null;
  readonly at: string;
}

interface SkillCount {
  lastUsedAt: string;
  readonly days: Map<string, number>;
}

const READ_COMMAND =
  /(?:^|[\s"'(/])(?:cat|sed|head|tail|nl|less|more|bat|type|gc|Get-Content)\s+([^>]*)/i;
const SKILL_FILE =
  /(?:^|[\\/\s"'])skills[\\/]+(?:\.system[\\/]+)?([^\\/\s"'*?$<>{}]+)[\\/]+SKILL\.md/gi;

function openedSkills(command: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (const part of command.split(/[|;&\n]+/)) {
    if (/\bsed\s+(?:\S+\s+)*?(?:-[a-z]*i|--in-place)/i.test(part)) continue;
    const read = READ_COMMAND.exec(part)?.[1];
    if (read === undefined) continue;
    for (const match of read.matchAll(SKILL_FILE)) if (match[1]) names.add(match[1]);
  }
  return names;
}

function skillToolName(input: string | null): string | undefined {
  return (
    Option.getOrUndefined(decodeSkillInput(input))?.skill.trim().replace(/^\//, "") || undefined
  );
}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const scope = yield* Effect.scope;
  const starting = yield* Semaphore.make(1);
  const usagePath = path.join(stateDir, "skill-library", "usage.json");

  let cursor = 0;
  let anchor: string | null = null;
  let since: string | null = null;
  let loaded = false;
  let scan: Fiber.Fiber<void> | undefined;
  const unfinished = new Set<string>();
  const counts = new Map<string, SkillCount>();

  const load = fileSystem.readFileString(usagePath).pipe(
    Effect.map(decodeStored),
    Effect.orElseSucceed(() => Option.none<typeof StoredUsage.Type>()),
    Effect.map((stored) => {
      loaded = true;
      if (Option.isNone(stored)) return;
      ({ cursor, anchor, since } = stored.value);
      for (const id of stored.value.unfinished) unfinished.add(id);
      for (const { name, lastUsedAt, days } of stored.value.skills) {
        counts.set(name, { lastUsedAt, days: new Map(Object.entries(days)) });
      }
    }),
  );

  const save = Effect.fnUntraced(function* () {
    const contents = yield* encodeStored({
      version: 1,
      cursor,
      anchor,
      since,
      unfinished: [...unfinished],
      skills: Array.from(counts, ([name, { lastUsedAt, days }]) => ({
        name,
        lastUsedAt,
        days: Object.fromEntries(days),
      })),
    });
    yield* writeFileStringAtomically({ filePath: usagePath, contents }).pipe(
      Effect.provide(context),
    );
  });

  const add = (name: string, at: string) => {
    const count = counts.get(name) ?? { lastUsedAt: at, days: new Map<string, number>() };
    counts.set(name, count);
    if (at > count.lastUsedAt) count.lastUsedAt = at;
    const day = at.slice(0, 10);
    count.days.set(day, (count.days.get(day) ?? 0) + 1);
  };

  const countRow = (row: ItemRow) => {
    if (row.type === "command_execution") {
      for (const name of openedSkills(row.input ?? "")) add(name, row.at);
      return;
    }
    const name = skillToolName(row.input);
    if (name !== undefined) {
      unfinished.delete(row.id);
      add(name, row.at);
    } else if (["pending", "running", "waiting"].includes(row.status)) {
      if (unfinished.size < MAX_UNFINISHED) unfinished.add(row.id);
    } else {
      unfinished.delete(row.id);
    }
  };

  const columns = sql`turn_item_id AS id, type, status,
    json_extract(payload_json, '$.input') AS input,
    COALESCE(json_extract(payload_json, '$.startedAt'), updated_at) AS at`;

  // VACUUM renumbers rowids but keeps their order, so the last counted item finds the new cursor.
  const relocateCursor = Effect.fn("SkillUsage.relocateCursor")(function* (last: number) {
    if (anchor === null) return;
    const [row] = yield* sql<{ readonly position: number }>`
      SELECT rowid AS position FROM orchestration_v2_projection_turn_items
      WHERE turn_item_id = ${anchor}`.pipe(NodeSqliteClient.readOnly);
    cursor = row?.position ?? Math.min(cursor, last);
  });

  const recheckUnfinished = Effect.fn("SkillUsage.recheckUnfinished")(function* () {
    if (unfinished.size === 0) return;
    const rows = yield* sql<ItemRow>`
      SELECT ${columns} FROM orchestration_v2_projection_turn_items
      WHERE turn_item_id IN ${sql.in([...unfinished])} AND json_valid(payload_json)`.pipe(
      NodeSqliteClient.readOnly,
    );
    const found = new Set(rows.map((row) => row.id));
    for (const id of unfinished) if (!found.has(id)) unfinished.delete(id);
    rows.forEach(countRow);
  });

  const scanNewRows = Effect.fn("SkillUsage.scan")(function* () {
    const [head] = yield* sql<{ readonly last: number | null }>`
      SELECT MAX(rowid) AS last FROM orchestration_v2_projection_turn_items`.pipe(
      NodeSqliteClient.readOnly,
    );
    const last = head?.last ?? 0;
    yield* relocateCursor(last);
    yield* recheckUnfinished();
    if (since === null) {
      const [first] = yield* sql<{ readonly at: string }>`
        SELECT updated_at AS at FROM orchestration_v2_projection_turn_items
        ORDER BY rowid LIMIT 1`.pipe(NodeSqliteClient.readOnly);
      since = first?.at ?? null;
    }
    for (let windows = 1; cursor < last; windows++) {
      const end = Math.min(cursor + WINDOW_ROWS, last);
      const rows = yield* sql<ItemRow>`
        SELECT ${columns} FROM orchestration_v2_projection_turn_items
        WHERE rowid > ${cursor} AND rowid <= ${end}
          AND type IN ('dynamic_tool', 'command_execution')
          AND CASE WHEN type = 'dynamic_tool'
            THEN payload_json LIKE '%"toolName":"Skill"%'
            ELSE payload_json LIKE '%SKILL.md%' END
          AND json_valid(payload_json)
          AND (type = 'command_execution' OR json_extract(payload_json, '$.toolName') = 'Skill')`.pipe(
        NodeSqliteClient.readOnly,
      );
      const [boundary] = yield* sql<{ readonly id: string }>`
        SELECT turn_item_id AS id FROM orchestration_v2_projection_turn_items
        WHERE rowid <= ${end} ORDER BY rowid DESC LIMIT 1`.pipe(NodeSqliteClient.readOnly);
      rows.forEach(countRow);
      cursor = end;
      anchor = boundary?.id ?? anchor;
      if (windows % WINDOWS_PER_SAVE === 0) yield* save();
      yield* Effect.yieldNow;
    }
    yield* save();
  });

  const startScan = starting.withPermits(1)(
    Effect.gen(function* () {
      if (!loaded) yield* load;
      if (scan !== undefined && scan.pollUnsafe() === undefined) return scan;
      scan = yield* scanNewRows().pipe(
        Effect.catchCause((cause) => Effect.logWarning("Couldn't count skill uses.", cause)),
        Effect.forkIn(scope),
      );
      return scan;
    }),
  );

  const read: SkillUsage["Service"]["read"] = Effect.gen(function* () {
    const running = yield* startScan;
    yield* Fiber.join(running).pipe(Effect.timeoutOption(READ_WAIT));
    const recent = DateTime.formatIso(
      DateTime.subtract(yield* DateTime.now, { days: RECENT_DAYS }),
    ).slice(0, 10);
    const skills = Array.from(counts, ([name, { lastUsedAt, days }]) => {
      let uses = 0;
      let usesLast30Days = 0;
      for (const [day, count] of days) {
        uses += count;
        if (day > recent) usesLast30Days += count;
      }
      return { name, uses, usesLast30Days, lastUsedAt };
    });
    return { since, skills: skills.toSorted((a, b) => b.uses - a.uses) };
  }).pipe(Effect.withSpan("SkillUsage.read"));

  return SkillUsage.of({ read });
});

export const layer = Layer.effect(SkillUsage, make);
