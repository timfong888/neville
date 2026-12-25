import { describe, expect, it } from "vitest";
import limits from "@/config/limits.json";

export function testSlotAccounting(options: {
  route: string;
  post: (request: Request) => Promise<Response>;
  request: (ip: string) => Request;
  setSpeechFails: (fails: boolean) => void;
  ips: [string, string];
}) {
  const { route, post, request, setSpeechFails, ips } = options;
  const fill = async (ip: string) => {
    for (let i = 0; i < limits.perIpPerDay - 1; i++) {
      expect((await post(request(ip))).status).toBe(200);
    }
  };

  describe(`${route} slot accounting after spend`, () => {
    it("keeps the slot when voice fails after a paid call", async () => {
      await fill(ips[0]);
      setSpeechFails(true);
      expect((await post(request(ips[0]))).status).toBe(502);
      setSpeechFails(false);
      expect((await post(request(ips[0]))).status).toBe(429);
    });

    it("releases the slot when the kill switch prevents any paid call", async () => {
      await fill(ips[1]);
      process.env.SPEECH_ENABLED = "false";
      expect((await post(request(ips[1]))).status).toBe(503);
      delete process.env.SPEECH_ENABLED;
      expect((await post(request(ips[1]))).status).toBe(200);
    });
  });
}
