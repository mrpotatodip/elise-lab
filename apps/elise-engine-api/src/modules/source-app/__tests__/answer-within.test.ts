import { describe, expect, it } from "vitest";
import { answerWithin } from "#/modules/source-app/utils";

const ignore = () => {};

describe("a webhook answered before Source gives up on it", () => {
  it("answers for slow work and keeps it running", async () => {
    const kept: Promise<unknown>[] = [];
    const work = new Promise<string>((resolve) => setTimeout(() => resolve("done"), 20));

    const answer = await answerWithin(work, 1, "late", (promise) => kept.push(promise));
    await Promise.all(kept);

    expect([answer, kept.length]).toEqual(["late", 1]);
  });

  it("passes on a quick failure, so Source sends the event again", async () => {
    const work = Promise.reject(new Error("read failed"));

    await expect(answerWithin(work, 1000, "late", ignore)).rejects.toThrow("read failed");
  });
});
