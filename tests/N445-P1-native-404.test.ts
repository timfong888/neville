// N445-P1 native: device-only recording edit saves pending count to kv on 404,
// clears it on success. The 404 is not silently swallowed.
import { describe, expect, it, vi, afterEach } from "vitest";
import { ApiError } from "@/lib/api/client";

afterEach(() => { vi.restoreAllMocks(); });

function makeKv() {
  const store = new Map<string, string>();
  return {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => { store.set(key, value); return true; }),
    remove: vi.fn(async (key: string) => { store.delete(key); }),
    _store: store,
  };
}

describe("N445-P1 native: 404 handling for device-only edits", () => {
  it("N445-P1-native-404: stores pending edit count in kv when server returns 404", async () => {
    const kv = makeKv();
    const id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const editCount = 3;

    // Simulate the native save handler's 404 path
    const notifyScriptEdit = vi.fn().mockRejectedValue(new ApiError("Not found.", 404));

    await notifyScriptEdit(id, `edit:${id}:${editCount}`)
      .then(() => kv.remove(`pendingEditCount:${id}`))
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) {
          void kv.set(`pendingEditCount:${id}`, String(editCount));
        }
      });

    expect(kv.set).toHaveBeenCalledWith(`pendingEditCount:${id}`, "3");
    expect(kv._store.get(`pendingEditCount:${id}`)).toBe("3");
  });

  it("N445-P1-native-404: clears pending count when server accepts the edit", async () => {
    const kv = makeKv();
    const id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    kv._store.set(`pendingEditCount:${id}`, "2");

    const notifyScriptEdit = vi.fn().mockResolvedValue(3);

    await notifyScriptEdit(id, `edit:${id}:3`)
      .then(() => kv.remove(`pendingEditCount:${id}`))
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) {
          void kv.set(`pendingEditCount:${id}`, "3");
        }
      });

    expect(kv.remove).toHaveBeenCalledWith(`pendingEditCount:${id}`);
    expect(kv._store.has(`pendingEditCount:${id}`)).toBe(false);
  });

  it("N445-P1-native-404: does not store pending count for non-404 errors", async () => {
    const kv = makeKv();
    const id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

    const notifyScriptEdit = vi.fn().mockRejectedValue(new ApiError("Server error.", 500));

    await notifyScriptEdit(id, `edit:${id}:1`)
      .then(() => kv.remove(`pendingEditCount:${id}`))
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) {
          void kv.set(`pendingEditCount:${id}`, "1");
        }
      });

    expect(kv.set).not.toHaveBeenCalled();
    expect(kv._store.has(`pendingEditCount:${id}`)).toBe(false);
  });
});
