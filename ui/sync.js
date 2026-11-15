// Reading characters from D&D Beyond through the app, and keeping linked characters up to date. Which Koldron character
// follows which D&D Beyond link is kept in the addon's storage: `{ links: { "<campaign>/<character id>": { link } } }`.
// D&D Beyond is master of the numbers (classes, HP, AC, initiative, passives, death saves); who the character is
// (name, player, picture) is the app's once the character is added, so a sync never sends those.
import { call } from "./koldron.js";
import { API, avatarUrl, changed, characterId, sheet } from "./ddb.js";

export const linkKey = (campaign, character) => `${campaign}/${character}`;

export async function readLinks() {
  return (await call("storage.get"))?.links ?? {};
}

export async function writeLinks(links) {
  await call("storage.set", { links });
}

// shortcut: the HTTP status is read from the app's error text ("…: http status: 403"); read a structured status
// from net.fetch if the app ever sends one.
function reason(message) {
  const status = Number(/status:\s*(\d{3})/.exec(message)?.[1]);
  if (status === 401 || status === 403) return "This character isn't public. In D&D Beyond, set its privacy to Public, then try again.";
  if (status === 404) return "D&D Beyond has no character with that link.";
  if (status) return `D&D Beyond answered with error ${status}. Try again later.`;
  return `Couldn't reach D&D Beyond. ${message}`;
}

/** D&D Beyond's data of the public character behind a share link. Throws with a reason to show. */
export async function fetchCharacter(link) {
  const id = characterId(link);
  let bytes;
  try {
    bytes = await call("net.fetch", API + id);
  } catch (e) {
    throw new Error(reason(e.message));
  }
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("D&D Beyond sent something that isn't a character.");
  }
  if (body?.success !== true || typeof body.data !== "object" || body.data === null) {
    throw new Error(`D&D Beyond couldn't send the character. ${body?.message ?? ""}`.trim());
  }
  return body.data;
}

let owns = null;

/** The fields this addon owns, as its manifest says (`characters.owns`): the app only takes those from it. */
function ownedFields() {
  owns ??= fetch("../addon.json")
    .then((r) => r.json())
    .then((manifest) => manifest.characters?.owns ?? [])
    .catch((e) => {
      owns = null; // try again next time
      throw e;
    });
  return owns;
}

/** D&D Beyond's values of the fields this addon owns, so a sync compares and sends only those. */
export async function statsOf(data) {
  const [fields, fresh] = [await ownedFields(), sheet(data)];
  return Object.fromEntries(fields.filter((f) => f in fresh).map((f) => [f, fresh[f]]));
}

/** Sets D&D Beyond's picture on the character. A picture that can't be had is no reason to fail: it's left out. */
export async function takePicture(campaign, id, data) {
  const url = avatarUrl(data);
  if (!url) return;
  try {
    await call("characters.setPicture", campaign, id, await call("net.fetch", url));
  } catch {
    // no picture this time; the character is saved
  }
}

/**
 * Reads every character of the campaign linked here from D&D Beyond again and saves those that changed. One failing
 * doesn't stop the others: offline, or when D&D Beyond refuses, its last copy stays. Returns how each one went:
 * `{ id, name, error }`, `error` null when it worked.
 */
export async function syncCampaign(campaign) {
  const [characters, links] = await Promise.all([call("characters.list", campaign), readLinks()]);
  const results = [];
  for (const character of characters) {
    const link = links[linkKey(campaign, character.id)];
    if (!link) continue;
    try {
      const fresh = await statsOf(await fetchCharacter(link.link));
      if (changed(character, fresh)) await call("characters.save", campaign, { ...character, ...fresh });
      results.push({ id: character.id, name: character.name, error: null });
    } catch (e) {
      results.push({ id: character.id, name: character.name, error: e.message });
    }
  }
  return results;
}
