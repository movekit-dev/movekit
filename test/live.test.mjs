import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMoveKitClient, MoveKitError } from "../index.js";

describe("MoveKit live production read-only smoke tests", () => {
  const client = createMoveKitClient({ apiKey: null });

  it("lists sample exercises and searches full catalogue keyless", async () => {
    const sample = await client.listExercises({ limit: 5 });
    assert.equal(sample.meta.account, "sample");
    assert.ok(sample.data.length > 0);
    assert.equal(sample.data[0].access, "licensed");

    const search = await client.listExercises({ q: "bench press", access: "all", limit: 5 });
    assert.ok(search.data.length > 0);
    assert.ok(search.data.some((ex) => ex.slug.includes("bench-press")));
  });

  it("reads taxonomies, entitlements, OpenAPI spec, and public catalog.json", async () => {
    const [tax, ent, spec, catalog] = await Promise.all([
      client.getTaxonomies(),
      client.getEntitlements(),
      client.getOpenApiSpec(),
      client.fetchCatalog(),
    ]);

    assert.ok(tax.data.muscles.includes("Chest"));
    assert.ok(tax.data.equipment.includes("Barbell"));
    assert.equal(ent.data.tenantId, "sample");
    assert.equal(ent.data.licensedExerciseIds.length, 12);
    assert.equal(spec.openapi, "3.1.2");
    assert.equal(catalog.count, catalog.exercises.length);
    assert.ok(catalog.count >= 500);
  });

  it("checks exercise coverage against live 588-exercise catalogue", async () => {
    const report = await client.checkCoverage([
      "Barbell Bench Press",
      "Pull Ups",
      "Cable Row Bar Standing Row",
      "Nonexistent Unicorn Lift 9999",
    ]);
    assert.equal(report.matchedCount, 3);
    assert.equal(report.unmatchedCount, 1);
    assert.ok(report.ownedCount >= 1);
  });

  it("returns structured MoveKitError on locked exercise and verifies 1 live sample poster delivery", async () => {
    await assert.rejects(
      () => client.getExercise("barbell-bench-press"),
      (err) => err instanceof MoveKitError && err.status === 403 && err.code === "asset_not_licensed" && Boolean(err.purchase?.exerciseUrl),
    );

    const { data: ex } = await client.getExercise("cable-row-bar-standing-row");
    const posterAsset = ex.assets.find((a) => a.id.endsWith("-poster"));
    assert.ok(posterAsset, "expected poster asset on sample exercise");
    const { data: deliveries } = await client.getDownloadUrls([posterAsset.id]);
    assert.equal(deliveries.length, 1);
    const bytes = await client.downloadDelivery(deliveries[0], { verifyHash: true });
    assert.equal(bytes.byteLength, posterAsset.bytes);
  });
});
