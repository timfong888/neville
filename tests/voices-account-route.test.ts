import { afterEach, describe, expect, it, vi } from "vitest";
import limits from "@/config/limits.json";

vi.mock("server-only", () => ({}));
const { currentUser } = vi.hoisted(() => ({ currentUser: vi.fn() }));
vi.mock("@/lib/server/accounts", () => ({ currentUser }));
import { GET } from "@/app/api/voices/route";
const req = new Request("http://localhost/api/voices", { headers: { "X-Neville-Voice-Contract": "fixed-v1" } });
const originalProvider = limits.adultExplicitTtsProvider;

afterEach(() => {
  vi.unstubAllEnvs();
  currentUser.mockReset();
  limits.adultExplicitTtsProvider = originalProvider;
});

describe("account voice disclosure", () => {
  it("does not report standard voices when account lookup fails", async () => {
    currentUser.mockRejectedValue(new Error("Account unavailable"));
    await expect(GET(req)).rejects.toThrow("Account unavailable");
  });

  it("discloses the fixed voice to an allowlisted account before Create", async () => {
    vi.stubEnv("ADULT_TIER_ENABLED", "true");
    vi.stubEnv("ADULT_TIER_EMAILS", "fixed@example.com");
    limits.adultExplicitTtsProvider = "orpheus-tara";
    currentUser.mockResolvedValue({ id: "fixed-account", email: "fixed@example.com" });
    const legacy = await (await GET(new Request("http://localhost/api/voices"))).json();
    expect(legacy).not.toHaveProperty("fixedVoice");
    const response = await GET(req);
    expect(await response.json()).toMatchObject({ voiceRoute: "adult", fixedVoice: { id: "orpheus-tara" } });
  });

  it("keeps the standard picker for signed-out listeners", async () => {
    currentUser.mockResolvedValue(null);
    const body = await (await GET(req)).json();
    expect(body.voices.length).toBeGreaterThan(0);
    expect(body).not.toHaveProperty("fixedVoice");
  });
});
