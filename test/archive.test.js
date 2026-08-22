import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_FULL_ARCHIVE_PAYLOAD,
  archivePayloadBytes,
  shouldFallbackFullArchive,
  textureNeedsDecodeWarning,
} from "../lib/pipeline.js";

test("archive payload counts shared file views without allocating a ZIP", () => {
  const files = [
    { name: "model.glb", data: new Uint8Array(100) },
    { name: "README.txt", data: "hello" },
  ];
  assert.equal(archivePayloadBytes(files), 105);
});

test("oversized Full archive falls back only when a GLB is available", () => {
  const huge = MAX_FULL_ARCHIVE_PAYLOAD + 1;
  assert.equal(shouldFallbackFullArchive("full", true, huge), true);
  assert.equal(shouldFallbackFullArchive("glb", true, huge), false);
  assert.equal(shouldFallbackFullArchive("full", false, huge), false);
  assert.equal(
    shouldFallbackFullArchive("full", true, MAX_FULL_ARCHIVE_PAYLOAD),
    false
  );
});

test("generated ORM maps are not reported as failed CDN decodes", () => {
  assert.equal(textureNeedsDecodeWarning({ fromOrmPack: true }), false);
  assert.equal(textureNeedsDecodeWarning({ fromDescramble: true }), false);
  assert.equal(textureNeedsDecodeWarning({ fromCapture: true }), false);
  assert.equal(textureNeedsDecodeWarning({ hasAlphaVariant: true }), false);
  assert.equal(textureNeedsDecodeWarning({}), true);
});
