import { beforeEach, expect, it, vi } from "vitest";
import type * as LibraryDb from "@/lib/server/libraryDb";

const state = vi.hoisted(() => ({ renamed: vi.fn(), owner: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/libraryRoute", () => ({ asOwner: state.owner }));
vi.mock("@/lib/server/libraryDb", async (importOriginal) => ({
  ...await importOriginal<typeof LibraryDb>(),
  renameManifestation: state.renamed,
}));

import { PATCH } from "@/app/api/library/manifestations/[id]/route";

const id = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id }) };
const request = (body: string) => new Request(`https://example.com/api/library/manifestations/${id}`, {
  method: "PATCH", headers: { origin: "https://example.com", "content-type": "application/json" }, body,
});

beforeEach(() => {
  state.renamed.mockReset();
  state.owner.mockReset();
  state.owner.mockImplementation(async (_req, fn) => fn({}, "profile"));
});

it("renames only the owned record and ignores script fields", async () => {
  state.renamed.mockResolvedValue(true);
  const res = await PATCH(request(JSON.stringify({ title: "  New   title ", lines: ["unwanted"] })), ctx);
  expect(res.status).toBe(200);
  expect(state.renamed).toHaveBeenCalledWith({}, "profile", id, "New title");
});

it("does not expose records owned by another profile", async () => {
  state.renamed.mockResolvedValue(false);
  expect((await PATCH(request(JSON.stringify({ title: "New" })), ctx)).status).toBe(404);
});

it.each(["not json", "{}", JSON.stringify({ title: "  " })])("rejects an invalid title", async (body) => {
  expect((await PATCH(request(body), ctx)).status).toBe(400);
  expect(state.owner).not.toHaveBeenCalled();
});
