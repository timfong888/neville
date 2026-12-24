import { describe, expect, it, vi } from "vitest";
import { checkTranslation, regexFallback, translateWish, YOUR_WORDS_HELPER } from "@/lib/translate";

vi.mock("server-only", () => ({}));

function modelResponse(lines: unknown[], title = "Test title") {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ lines, title }) } }],
  }), { status: 200 })));
}

describe("checkTranslation", () => {
  it.each([
    ["I am not anxious.", "You are not anxious."],
    ["I feel calm.", "You feel calm."],
    ["I have no debt.", "You have no debt."],
  ])("accepts an exact plain translation of %s", (input, output) => {
    expect(checkTranslation([input], [output])).toEqual({ ok: true });
  });

  it.each([
    ["I am not anxious.", "You are anxious."],
    ["I have no debt.", "You have debt."],
    ["I am calm and healthy.", "You are calm."],
    ["I am healthy.", "You are health."],
    ["I am calm.", "You are calm and healthy."],
    ["I want a house.", "You have a house."],
    ["I have a house.", "You have a House."],
  ])("rejects an unsafe translation of %s", (input, output) => {
    expect(checkTranslation([input], [output]).ok).toBe(false);
  });

  it("requires every sentence in order", () => {
    expect(checkTranslation(["I am calm.", "I feel healthy."], ["You are calm."]).ok).toBe(false);
    expect(checkTranslation(["I am calm.", "I feel healthy."], ["You feel healthy.", "You are calm."]).ok).toBe(false);
    expect(checkTranslation(["I am calm.", "I feel healthy."], ["You are calm.", "You feel healthy."])).toEqual({ ok: true });
  });
});

describe("regexFallback", () => {
  it("preserves unsupported statements and all their claims", () => {
    const sentences = ["I want peace, thank you.", "I was promoted.", "Thank you for healing me."];
    expect(regexFallback(sentences)).toEqual(sentences);
  });

  it("converts plain statements without changing negation", () => {
    expect(regexFallback(["I am not anxious.", "I have no debt.", "I feel calm."]))
      .toEqual(["You are not anxious.", "You have no debt.", "You feel calm."]);
  });

  it("retains complicated statements instead of guessing", () => {
    expect(regexFallback(["I am calm and my family is healthy."]))
      .toEqual(["I am calm and my family is healthy."]);
  });
});

describe("translateWish", () => {
  it("accepts a safe model result and title", async () => {
    modelResponse(["You are not anxious."]);
    expect(await translateWish("I am not anxious.", { key: "test-key" })).toEqual({
      lines: ["You are not anxious."], source: "model", title: "Test title",
    });
  });

  it("falls back when the model removes negation", async () => {
    modelResponse(["You are anxious."]);
    expect(await translateWish("I am not anxious.", { key: "test-key" })).toEqual({
      lines: ["You are not anxious."], source: "fallback",
    });
  });

  it("preserves unsupported input when the model changes its meaning", async () => {
    modelResponse(["You have a house."]);
    expect(await translateWish("I want a house.", { key: "test-key" })).toEqual({
      lines: ["I want a house."], source: "fallback",
    });
  });

  it("preserves every sentence when the model drops one", async () => {
    modelResponse(["You are calm."]);
    expect(await translateWish("I am calm. I have no debt.", { key: "test-key" })).toEqual({
      lines: ["You are calm.", "You have no debt."], source: "fallback",
    });
  });

  it("does not silently discard malformed model lines", async () => {
    modelResponse(["You are calm.", null]);
    expect(await translateWish("I am calm.", { key: "test-key" })).toEqual({
      lines: ["You are calm."], source: "fallback",
    });
  });

  it("falls back when the model is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("error", { status: 500 })));
    expect(await translateWish("I have no debt.", { key: "test-key" })).toEqual({
      lines: ["You have no debt."], source: "fallback",
    });
  });
});

describe("YOUR_WORDS_HELPER", () => {
  it("is the correct helper line", () => {
    expect(YOUR_WORDS_HELPER).toBe("Your words, spoken to you.");
  });
});
