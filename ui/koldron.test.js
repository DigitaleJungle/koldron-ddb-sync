import { expect, it, vi } from "vitest";

it("answers the app's request when the work is done, or with its error", async () => {
  let receive;
  const parent = { postMessage: vi.fn() };
  vi.stubGlobal("parent", parent);
  vi.stubGlobal("addEventListener", (_, handler) => (receive = handler));
  const { onRequest } = await import("./koldron.js");
  // The app answers every call, so the addon's own `addons.respond` settles too.
  parent.postMessage.mockImplementation(({ id }) => receive({ source: parent, data: { koldron: 1, id, ok: true, result: null } }));
  const answers = () => parent.postMessage.mock.calls.map(([m]) => [m.call, ...m.args]);
  const request = (id, message) => receive({ source: parent, data: { koldron: 1, event: "request", from: null, id, message } });

  onRequest(async (message) => {
    if (message === "bad") throw new Error("Offline.");
  });
  request(7, "good");
  await vi.waitFor(() => expect(answers()).toEqual([["addons.respond", 7, null]]));
  request(8, "bad");
  await vi.waitFor(() => expect(answers()[1]).toEqual(["addons.respond", 8, null, "Offline."]));
});
