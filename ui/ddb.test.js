import { describe, expect, it } from "vitest";
import { avatarUrl, changed, characterId, sheet } from "./ddb.js";

const m = (type, subType, value = null, statId = null) => ({ type, subType, value, fixedValue: value, statId });

/** A level 5 Barbarian with Unarmored Defense and a shield, a little like D&D Beyond sends it (Masters Companion's fixture). */
const barbarian = () => ({
  id: 7,
  name: "Alek",
  baseHitPoints: 40,
  removedHitPoints: 10,
  temporaryHitPoints: 3,
  stats: [16, 13, 16, 9, 10, 12].map((value, i) => ({ id: i + 1, value })),
  bonusStats: [{ id: 1, value: null }],
  overrideStats: [],
  classes: [{ level: 5, definition: { name: "Barbarian" } }],
  modifiers: {
    race: [m("bonus", "strength-score", 1), m("bonus", "constitution-score", 1)],
    class: [m("set", "unarmored-armor-class", null, 3), m("proficiency", "athletics"), m("expertise", "insight")],
    item: [{ ...m("bonus", "armor-class", 1), componentId: 300 }],
  },
  inventory: [
    { id: 1, equipped: true, definition: { id: 100, name: "Shield", armorTypeId: 4, armorClass: 2 } },
    { id: 3, equipped: false, definition: { id: 300, name: "Ring", canAttune: true } },
  ],
  deathSaves: { successCount: null, failCount: 1 },
  decorations: { avatarUrl: "https://www.dndbeyond.com/avatars/55766/641/x.jpeg?width=150&height=150" },
});

describe("D&D Beyond", () => {
  it("finds the character id in a share link", () => {
    expect(characterId("https://www.dndbeyond.com/characters/163615618/ulF5aR")).toBe(163615618);
    expect(characterId("  https://dndbeyond.com/characters/42  ")).toBe(42);
    expect(characterId("https://www.dndbeyond.com/profile/someone/characters/9?x#y")).toBe(9);
    for (const bad of ["dndbeyond.com/characters/42", "https://www.dndbeyond.com.evil.com/characters/42", "https://www.dndbeyond.com/characters/abc", "https://www.dndbeyond.com/characters/0", "https://www.dndbeyond.com/monsters/42"]) {
      expect(() => characterId(bad), bad).toThrow("isn't a D&D Beyond character link");
    }
  });

  it("works out hit points, armor class, initiative, passives and death saves", () => {
    const s = sheet(barbarian());
    // 40 + CON +3 × 5 levels; 10 removed.
    expect([s.maxHp, s.currentHp, s.tempHp]).toEqual([55, 45, 3]);
    // 10 + DEX 1 + CON 3 + shield 2; the ring's +1 doesn't count: it isn't equipped.
    expect(s.ac).toBe(16);
    expect(s.initiative).toBe(1);
    // WIS +0; Insight with expertise: +2 × proficiency 3.
    expect([s.passivePerception, s.passiveInsight, s.passiveInvestigation]).toEqual([10, 16, 9]);
    expect(s.deathSaves).toEqual({ successes: 0, failures: 1 });
    expect(s.classes).toEqual([{ name: "Barbarian", level: 5 }]);
  });

  it("adds the proficiency bonus or an ability modifier when a bonus says so", () => {
    const d = barbarian();
    d.modifiers.feat = [{ ...m("bonus", "initiative"), bonusTypes: [1] }, m("bonus", "initiative", null, 5)];
    // DEX +1, proficiency +3 (Alert), WIS +0.
    expect(sheet(d).initiative).toBe(4);
  });

  it("keeps within Koldron's limits and spots a change", () => {
    const d = barbarian();
    d.removedHitPoints = 99;
    d.deathSaves = { successCount: 5, failCount: -1 };
    const s = sheet(d);
    expect([s.currentHp, s.deathSaves.successes, s.deathSaves.failures]).toEqual([0, 3, 0]);
    expect(changed(s, sheet(d))).toBe(false);
    expect(changed({ ...s, currentHp: 4 }, s)).toBe(true);
    expect(avatarUrl(d)).toBe("https://www.dndbeyond.com/avatars/55766/641/x.jpeg");
    expect(avatarUrl({ decorations: { avatarUrl: "https://evil.com/x.png" } })).toBeNull();
  });
});
