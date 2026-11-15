// D&D Beyond characters, read-only: the character id in a share link, and the numbers Koldron keeps for a character,
// worked out the way D&D Beyond does (base scores plus modifiers). Ported from Masters Companion's ddb.rs; only what a
// Koldron character has. Pure functions: no calls to the app here.

export const API = "https://character-service.dndbeyond.com/character/v5/character/";
const ABILITY_NAMES = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];
/** D&D Beyond's skill slugs Koldron keeps a passive of, with their ability (index into ABILITY_NAMES). */
const PASSIVE_SKILLS = { perception: 4, insight: 4, investigation: 3 };
/** Koldron's limits (src-tauri/src/commands/characters.rs). */
const MAX_TEXT = 100;
const MAX_DEATH_SAVES = 3;

/**
 * The character id in a share link, `https://www.dndbeyond.com/characters/<id>[/<code>]` or
 * `https://www.dndbeyond.com/profile/<user>/characters/<id>`. Throws when it isn't one.
 */
export function characterId(link) {
  const bad = () => new Error("That isn't a D&D Beyond character link. Paste a share link like https://www.dndbeyond.com/characters/123456789/AbCdEf.");
  const rest = link.trim().replace(/^https?:\/\//, "");
  if (rest === link.trim()) throw bad();
  const slash = rest.indexOf("/");
  if (slash < 0 || !["www.dndbeyond.com", "dndbeyond.com"].includes(rest.slice(0, slash).toLowerCase())) throw bad();
  const parts = rest.slice(slash + 1).split(/[?#]/)[0].split("/").filter(Boolean);
  const at = parts[0] === "characters" ? 1 : parts[0] === "profile" && parts[2] === "characters" ? 3 : -1;
  const id = at > 0 && /^\d+$/.test(parts[at] ?? "") ? Number(parts[at]) : 0;
  if (!(id > 0)) throw bad();
  return id;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);
const int = (v) => num(v) ?? 0;
const list = (v) => (Array.isArray(v) ? v : []);
const modifier = (score) => Math.floor((score - 10) / 2);
/** D&D Beyond's stat ids are 1–6, STR to CHA. */
const abilityOf = (statId) => (num(statId) >= 1 && num(statId) <= 6 ? num(statId) - 1 : null);

/** Equipped items, and only attuned ones when they need attunement: those whose modifiers count. */
const inUse = (item) => item.equipped === true && (item.definition?.canAttune !== true || item.isAttuned === true);

function modifiers(d) {
  const items = new Set(list(d.inventory).filter(inUse).flatMap((i) => [int(i.definition?.id), int(i.id)]));
  const out = [];
  for (const [source, mods] of Object.entries(d.modifiers ?? {})) {
    for (const m of list(mods)) {
      if (source === "item" && !items.has(int(m.componentId))) continue;
      out.push({
        ty: m.type ?? "",
        sub: m.subType ?? "",
        value: num(m.fixedValue) ?? num(m.value) ?? 0,
        stat: abilityOf(m.statId),
        // A bonus of the proficiency bonus, given as bonus type 1 instead of a number (Alert's initiative).
        plusPb: list(m.bonusTypes).some((t) => int(t) === 1),
      });
    }
  }
  return out;
}

function scores(d, mods) {
  return ABILITY_NAMES.map((name, i) => {
    const byId = (key) => num(list(d[key]).find((s) => int(s.id) === i + 1)?.value);
    const sub = `${name}-score`;
    let score = (byId("stats") ?? 10) + (byId("bonusStats") ?? 0);
    score += mods.filter((m) => m.ty === "bonus" && m.sub === sub).reduce((a, m) => a + m.value, 0);
    // "set" scores are a minimum (Gauntlets of Ogre Power); an override replaces everything.
    const set = mods.filter((m) => m.ty === "set" && m.sub === sub).map((m) => m.value);
    if (set.length) score = Math.max(score, ...set);
    return byId("overrideStats") ?? score;
  });
}

function context(d) {
  const mods = modifiers(d);
  const by = scores(d, mods).map(modifier);
  const level = Math.max(1, list(d.classes).reduce((a, c) => a + int(c.level), 0));
  const pb = 2 + Math.floor((level - 1) / 4);
  const has = (ty, sub) => mods.some((m) => m.ty === ty && m.sub === sub);
  // A bonus is its number, plus the proficiency bonus when its bonus type says so, plus its ability's modifier.
  const sum = (ty, sub) =>
    mods.filter((m) => m.ty === ty && m.sub === sub).reduce((a, m) => a + m.value + (m.plusPb ? pb : 0) + (m.ty === "bonus" && m.stat !== null ? by[m.stat] : 0), 0);
  return { mods, by, level, pb, has, sum };
}

function armorClass(d, ctx) {
  const dex = ctx.by[1];
  const equipped = list(d.inventory).filter((i) => i.equipped === true).map((i) => i.definition ?? {});
  const body = equipped
    .map((def) => ({ 1: int(def.armorClass) + dex, 2: int(def.armorClass) + Math.min(dex, 2), 3: int(def.armorClass) })[int(def.armorTypeId)])
    .filter((ac) => ac !== undefined);
  const shield = Math.max(0, ...equipped.filter((def) => int(def.armorTypeId) === 4).map((def) => int(def.armorClass)));
  let base;
  if (body.length) base = Math.max(...body) + ctx.sum("bonus", "armored-armor-class");
  else {
    // Unarmored Defense adds an ability (Barbarian CON, Monk WIS); Draconic Resilience a fixed 3.
    const extra = Math.max(0, ...ctx.mods.filter((m) => m.ty === "set" && m.sub === "unarmored-armor-class").map((m) => (m.stat === null ? m.value : ctx.by[m.stat])));
    base = 10 + dex + extra + ctx.sum("bonus", "unarmored-armor-class");
  }
  return base + shield + ctx.sum("bonus", "armor-class");
}

function passive(skill, ctx) {
  const ability = PASSIVE_SKILLS[skill];
  const half = ctx.has("half-proficiency-round-up", "ability-checks") ? Math.ceil(ctx.pb / 2) : ctx.has("half-proficiency", "ability-checks") ? Math.floor(ctx.pb / 2) : 0;
  const extra = ctx.has("expertise", skill) ? 2 * ctx.pb : ctx.has("proficiency", skill) ? ctx.pb : half;
  const checks = ctx.sum("bonus", "ability-checks") + ctx.sum("bonus", `${ABILITY_NAMES[ability]}-ability-checks`);
  return 10 + ctx.by[ability] + extra + checks + ctx.sum("bonus", skill) + ctx.sum("bonus", `passive-${skill}`);
}

const clampText = (text) => [...String(text ?? "").trim()].slice(0, MAX_TEXT).join("");
const nonNegative = (n) => Math.max(0, n);

/**
 * The fields of a Koldron character that come from D&D Beyond's character data (`data` of its answer). The name is
 * D&D Beyond's; the caller puts a typed one in its place.
 */
export function sheet(d) {
  const ctx = context(d);
  const maxHp = num(d.overrideHitPoints) ?? int(d.baseHitPoints) + int(d.bonusHitPoints) + (ctx.by[2] + ctx.sum("bonus", "hit-points-per-level")) * ctx.level + ctx.sum("bonus", "hit-points");
  const deathSave = (v) => Math.min(MAX_DEATH_SAVES, nonNegative(int(v)));
  return {
    name: clampText(d.name) || "Unnamed",
    classes: list(d.classes)
      .map((c) => ({ name: clampText(c.definition?.name) || "Class", level: Math.min(20, Math.max(1, int(c.level))) }))
      .filter((c, i, all) => all.slice(0, i).reduce((a, x) => a + x.level, 0) + c.level <= 20),
    maxHp: nonNegative(maxHp),
    currentHp: nonNegative(maxHp - int(d.removedHitPoints)),
    tempHp: nonNegative(int(d.temporaryHitPoints)),
    ac: nonNegative(armorClass(d, ctx)),
    initiative: ctx.by[1] + ctx.sum("bonus", "initiative"),
    passivePerception: nonNegative(passive("perception", ctx)),
    passiveInsight: nonNegative(passive("insight", ctx)),
    passiveInvestigation: nonNegative(passive("investigation", ctx)),
    deathSaves: { successes: deathSave(d.deathSaves?.successCount), failures: deathSave(d.deathSaves?.failCount) },
  };
}

/** D&D Beyond's picture of the character as uploaded (without the thumbnail size in its address), or null. */
export function avatarUrl(d) {
  const url = typeof d.decorations?.avatarUrl === "string" ? d.decorations.avatarUrl.trim() : "";
  return url.startsWith("https://www.dndbeyond.com/") ? url.split("?")[0] : null;
}

/** The fields `sheet` fills that differ between a saved character and a fresh sheet. */
export function changed(character, fresh) {
  return Object.keys(fresh).some((k) => JSON.stringify(character[k] ?? null) !== JSON.stringify(fresh[k]));
}
