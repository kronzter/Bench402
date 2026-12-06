import { createBuyerGuide } from "./agentGuide.ts";

const LAB_BASE = "8354774b399a10b85958f195bffe9b5774083665";
const CHALLENGE_REPO = "https://github.com/kronzter/bench402-challenge";
const CHALLENGE_COMMIT = "1111111111111111111111111111111111111111";

describe("createBuyerGuide", () => {
  it("checks out the lab base when no separate challenge commit is given", () => {
    const { clone, buyerPrompt } = createBuyerGuide(
      "https://github.com/kronzter/Bench402",
      LAB_BASE,
      "https://judge.example",
    );
    expect(clone).toContain(`git checkout ${LAB_BASE}`);
    expect(buyerPrompt).toContain(`at commit ${LAB_BASE}.`);
  });

  it("checks out the challenge commit and names the lab base it matches", () => {
    const { clone, buyerPrompt, agentGuide } = createBuyerGuide(
      CHALLENGE_REPO,
      LAB_BASE,
      "https://judge.example",
      CHALLENGE_COMMIT,
    );
    expect(clone).toBe(
      `git clone ${CHALLENGE_REPO} hil402-challenge\ncd hil402-challenge\ngit checkout ${CHALLENGE_COMMIT}`,
    );
    expect(buyerPrompt).toContain(`Work only in ${CHALLENGE_REPO} at commit ${CHALLENGE_COMMIT}.`);
    expect(buyerPrompt).toContain(`lab's pinned base ${LAB_BASE}`);
    expect(agentGuide).not.toContain(`git checkout ${LAB_BASE}`);
  });

  it("treats a challenge commit equal to the lab base like no override", () => {
    const withSame = createBuyerGuide(CHALLENGE_REPO, LAB_BASE, "", LAB_BASE);
    const without = createBuyerGuide(CHALLENGE_REPO, LAB_BASE, "");
    expect(withSame).toEqual(without);
  });
});
