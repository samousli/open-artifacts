import { and, asc, eq } from "drizzle-orm";
import type { Database, DbOrTx } from "../db/client.js";
import { artifactDatasets, artifacts, artifactVersions } from "../db/schema.js";
import type { Identity } from "../types.js";
import { actorRef } from "./identity.js";
import { assertValidSpec, type Datasets } from "./spec.js";
import { assertWithinQuota, type EffectiveQuota } from "./quota.js";

export const MAX_DATASETS_PER_ARTIFACT = 32;
const NAME = /^[A-Za-z][\w-]{0,63}$/;

/** A dataset change the artifact can't take: wrong kind, bad name, or over a limit. */
export class DatasetError extends Error {
  constructor(message: string) {
    super(message);
  }
}

const bytesOf = (data: unknown) => Buffer.byteLength(JSON.stringify(data), "utf8");

/** Stored size of a set of datasets: the sum of their `size_bytes` rows. */
export const datasetsBytes = (datasets: Datasets) => Object.values(datasets).reduce<number>((sum, data) => sum + bytesOf(data), 0);

/**
 * Checks a full set of datasets against the limits: valid names, at most `MAX_DATASETS_PER_ARTIFACT`,
 * and their JSON together no larger than the artifact source size limit.
 */
export function assertDatasetLimits(datasets: Datasets, maxArtifactSizeBytes: number): void {
  const names = Object.keys(datasets);
  const bad = names.find((n) => !NAME.test(n));
  if (bad !== undefined) throw new DatasetError(`dataset name "${bad}" must start with a letter and use only letters, digits, "_" or "-" (max 64)`);
  if (names.length > MAX_DATASETS_PER_ARTIFACT) throw new DatasetError(`at most ${MAX_DATASETS_PER_ARTIFACT} datasets per artifact`);
  const total = datasetsBytes(datasets);
  if (total > maxArtifactSizeBytes) throw new DatasetError(`datasets total ${total} bytes; the limit is ${maxArtifactSizeBytes}`);
}

/** The artifact's datasets by name, in name order (stable, so the compile cache key is too). */
export async function loadDatasets(db: DbOrTx, artifactId: string): Promise<Datasets> {
  const rows = await db.select({ name: artifactDatasets.name, data: artifactDatasets.data }).from(artifactDatasets).where(eq(artifactDatasets.artifactId, artifactId)).orderBy(asc(artifactDatasets.name));
  return Object.fromEntries(rows.map((r) => [r.name, r.data]));
}

export async function listDatasetSummaries(db: DbOrTx, artifactId: string) {
  return db
    .select({ name: artifactDatasets.name, sizeBytes: artifactDatasets.sizeBytes, updatedAt: artifactDatasets.updatedAt })
    .from(artifactDatasets)
    .where(eq(artifactDatasets.artifactId, artifactId))
    .orderBy(asc(artifactDatasets.name));
}

export async function insertDatasets(db: DbOrTx, artifactId: string, datasets: Datasets, identity: Identity): Promise<void> {
  const by = actorRef(identity);
  const rows = Object.entries(datasets).map(([name, data]) => ({ artifactId, name, data, sizeBytes: bytesOf(data), updatedByType: by.ownerType, updatedById: by.ownerId }));
  if (rows.length) await db.insert(artifactDatasets).values(rows);
}

/**
 * Sets one dataset (`data: null` deletes it) after checking that the artifact's current version
 * still compiles with the result, so a page never starts failing because its data changed: a
 * reference to a deleted dataset, or data a chart can't draw, is refused here instead. No new
 * version is created; every view renders the new data from the next request on.
 */
export async function setDataset(
  db: Database,
  artifact: typeof artifacts.$inferSelect,
  input: { name: string; data: unknown; identity: Identity; maxArtifactSizeBytes: number; quota: EffectiveQuota },
): Promise<{ name: string; sizeBytes: number | null; datasets: string[] }> {
  if (artifact.kind !== "spec") throw new DatasetError(`only 'spec' artifacts have datasets; this one is '${artifact.kind}'`);
  return db.transaction(async (tx) => {
    // Serialises dataset writes per artifact, so two concurrent writers can't each pass the limit check.
    await tx.select({ id: artifacts.id }).from(artifacts).where(eq(artifacts.id, artifact.id)).for("update");
    const next = await loadDatasets(tx, artifact.id);
    const beforeBytes = datasetsBytes(next);
    if (input.data === null) {
      if (!Object.hasOwn(next, input.name)) throw new DatasetError(`no dataset named "${input.name}"`);
      delete next[input.name];
    } else {
      next[input.name] = input.data;
    }
    assertDatasetLimits(next, input.maxArtifactSizeBytes);
    const growth = datasetsBytes(next) - beforeBytes;
    if (growth > 0) await assertWithinQuota(tx, { orgId: artifact.orgId, artifactId: artifact.id, quota: input.quota, additionalBytes: growth });
    const current = artifact.currentVersionId ? await tx.query.artifactVersions.findFirst({ where: eq(artifactVersions.id, artifact.currentVersionId) }) : undefined;
    if (current) assertValidSpec(current.content, next);

    await tx.update(artifacts).set({ updatedAt: new Date() }).where(eq(artifacts.id, artifact.id));
    if (input.data === null) {
      await tx.delete(artifactDatasets).where(and(eq(artifactDatasets.artifactId, artifact.id), eq(artifactDatasets.name, input.name)));
      return { name: input.name, sizeBytes: null, datasets: Object.keys(next) };
    }
    const by = actorRef(input.identity);
    const sizeBytes = bytesOf(input.data);
    const values = { data: input.data, sizeBytes, updatedByType: by.ownerType, updatedById: by.ownerId, updatedAt: new Date() };
    await tx
      .insert(artifactDatasets)
      .values({ artifactId: artifact.id, name: input.name, ...values })
      .onConflictDoUpdate({ target: [artifactDatasets.artifactId, artifactDatasets.name], set: values });
    return { name: input.name, sizeBytes, datasets: Object.keys(next).sort() };
  });
}
