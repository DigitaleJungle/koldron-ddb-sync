import { beforeEach, describe, expect, it, vi } from "vitest";
import { call } from "./koldron.js";
import { sheet } from "./ddb.js";
import { syncCampaign } from "./sync.js";

vi.mock("./koldron.js", () => ({ call: vi.fn() }));

const ddb = (removedHitPoints) => ({ name: "X", baseHitPoints: 20, removedHitPoints, stats: [], classes: [{ level: 3, definition: { name: "Fighter" } }] });
const answer = (data) => new TextEncoder().encode(JSON.stringify({ success: true, data })).buffer;

describe("syncCampaign", () => {
  beforeEach(() => {
    vi.mocked(call).mockReset();
  });

  it("saves only linked characters that changed, and keeps going when one fails", async () => {
    const same = { ...sheet(ddb(0)), id: "a", name: "Same" };
    const hurt = { ...sheet(ddb(0)), id: "b", name: "Hurt" };
    const broken = { id: "c", name: "Broken" };
    const unlinked = { id: "d", name: "Unlinked" };
    const links = { "camp/a": { link: "https://www.dndbeyond.com/characters/1" }, "camp/b": { link: "https://www.dndbeyond.com/characters/2" }, "camp/c": { link: "https://www.dndbeyond.com/characters/3" } };
    vi.mocked(call).mockImplementation(async (name, ...args) => {
      if (name === "characters.list") return [same, hurt, broken, unlinked];
      if (name === "storage.get") return { links };
      if (name === "net.fetch") {
        const id = args[0].split("/").pop();
        if (id === "3") throw new Error("Couldn't connect: http status: 404");
        return answer(ddb(id === "2" ? 5 : 0));
      }
      if (name === "characters.save") return args[1];
      throw new Error(`unexpected ${name}`);
    });

    const results = await syncCampaign("camp");

    const saves = vi.mocked(call).mock.calls.filter(([name]) => name === "characters.save");
    expect(saves).toHaveLength(1);
    expect(saves[0][2]).toMatchObject({ id: "b", name: "Hurt", currentHp: hurt.maxHp - 5 });
    expect(results.map((r) => [r.id, r.error])).toEqual([
      ["a", null],
      ["b", null],
      ["c", "D&D Beyond has no character with that link."],
    ]);
  });
});
