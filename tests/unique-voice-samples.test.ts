// Regression guard: every enabled voice must have its own sample file.
// A shared sample causes users to hear the same audio for different voice choices.
// This test fails on the main branch before fix #565 (all Orpheus voices share
// orpheus-tara.mp3).
//
// Path uniqueness alone is insufficient — a file can be byte-copied under a new name
// and still produce the same audio. This test also compares SHA-256 hashes of the
// actual sample files so that content duplicates are caught too.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ENABLED_VOICES } from "@/lib/voices";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const publicDir = path.resolve(root, "public");

function sha256(filePath: string): string {
  // Resolve and verify the path stays within public/ — prevents path traversal.
  const abs = path.resolve(publicDir, filePath.replace(/^\//, ""));
  if (!abs.startsWith(publicDir + path.sep) && abs !== publicDir) {
    throw new Error(`sample path escapes public directory: ${filePath}`);
  }
  return createHash("sha256").update(readFileSync(abs)).digest("hex");
}

describe("voice samples", () => {
  it("no two enabled voices share a sample file path", () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const v of ENABLED_VOICES) {
      const prior = seen.get(v.sample);
      if (prior) {
        duplicates.push(`${v.id} and ${prior} both use ${v.sample}`);
      } else {
        seen.set(v.sample, v.id);
      }
    }
    expect(duplicates, "duplicate sample paths found").toEqual([]);
  });

  it("no two enabled voices share the same sample audio content", () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const v of ENABLED_VOICES) {
      const hash = sha256(v.sample);
      const prior = seen.get(hash);
      if (prior) {
        duplicates.push(`${v.id} and ${prior} have identical audio (sha256 ${hash.slice(0, 16)})`);
      } else {
        seen.set(hash, v.id);
      }
    }
    expect(duplicates, "duplicate sample audio content found").toEqual([]);
  });
});
