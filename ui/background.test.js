import { beforeEach, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ call: vi.fn(async () => null), context: null, request: null }));
vi.mock("./koldron.js", () => ({ call: app.call, onContext: (h) => (app.context = h), onRequest: (h) => (app.request = h) }));
vi.mock("./sync.js", () => ({ syncCampaign: vi.fn() }));
import { syncCampaign } from "./sync.js";

const settled = () => new Promise((resolve) => setTimeout(resolve));
const press = () => app.request({ type: "header", button: "refresh", campaign: "c" });
beforeEach(async () => {
  vi.resetModules();
  app.call.mockClear();
  vi.mocked(syncCampaign).mockReset().mockResolvedValue([]);
  await import("./background.js");
});

it("syncs when a running session is first opened and at each turn, on no other screen", async () => {
  const show = async (screen, turns) => (app.context({ campaign: "c", live: true, turns, screen }), await settled());
  const session = "/campaign/c/sessions/s/run";
  const fight = "/campaign/c/encounters/e/run";
  await show("/campaign/c", 0);
  await show("/campaign/c/sessions/s", 0);
  expect(syncCampaign).toHaveBeenCalledTimes(0);
  await show(session, 0);
  expect(syncCampaign).toHaveBeenCalledTimes(1);
  await show(fight, 0);
  await show(session, 0);
  expect(syncCampaign).toHaveBeenCalledTimes(1);
  await show(fight, 0);
  await show(fight, 1);
  await show(fight, 2);
  expect(syncCampaign).toHaveBeenCalledTimes(3);
});

it("the button syncs again after a sync still going, and says what failed", async () => {
  let finish;
  vi.mocked(syncCampaign).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  app.context({ campaign: "c", live: true, turns: 0, screen: "/campaign/c/sessions/s/run" });
  expect(syncCampaign).toHaveBeenCalledTimes(1);

  vi.mocked(syncCampaign).mockResolvedValueOnce([{ id: "a", name: "Mira", error: null }]);
  const pressed = press();
  expect(syncCampaign).toHaveBeenCalledTimes(1);
  finish([]);
  await pressed;
  expect(syncCampaign).toHaveBeenCalledTimes(2);
  expect(app.call).toHaveBeenCalledWith("ui.notify", "Characters updated.");

  vi.mocked(syncCampaign).mockResolvedValueOnce([{ id: "a", name: "Mira", error: "Offline." }]);
  await expect(press()).rejects.toThrow("Couldn't update Mira from D&D Beyond. Offline.");
});
