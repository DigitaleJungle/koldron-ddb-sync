// Keeps the open campaign's D&D Beyond characters up to date: the first time a running session is opened (since the app
// started), at every next or previous turn of an encounter, and with the Characters screen's header button. Never on a
// timer: each time is a request to D&D Beyond per linked character.
import { call, onContext, onRequest } from "./koldron.js";
import { syncCampaign } from "./sync.js";

const RUN_SESSION = /^\/campaign\/[^/]+\/sessions\/[^/]+\/run$/;
/** The running sessions opened already. */
const opened = new Set();
let turns = null;
/** The sync going on, if any: one at a time. */
let running = null;
/** Characters whose last sync failed, so the DM is told once when it fails and once when it works again. */
const failing = new Set();

const names = (list) => new Intl.ListFormat("en", { type: "conjunction" }).format(list.map((r) => r.name));

/** One message for all characters that stopped syncing and one for those working again: the app shows one at a time. */
function tell(results) {
  const failed = results.filter((r) => r.error && !failing.has(r.id));
  const recovered = results.filter((r) => !r.error && failing.has(r.id));
  failed.forEach((r) => failing.add(r.id));
  recovered.forEach((r) => failing.delete(r.id));
  const messages = [];
  // The reason of the first: they usually fail for the same one (offline).
  if (failed.length) messages.push(`Couldn't update ${names(failed)} from D&D Beyond. ${failed[0].error}`);
  if (recovered.length) messages.push(`${names(recovered)} ${recovered.length > 1 ? "are" : "is"} up to date with D&D Beyond again.`);
  if (messages.length) call("ui.notify", messages.join(" ")).catch(() => {});
}

/** Reads every linked character again, after a sync still going. */
async function start(campaign) {
  while (running) await running.catch(() => {});
  running = syncCampaign(campaign).finally(() => (running = null));
  return running;
}

async function sync(campaign) {
  try {
    tell(await start(campaign));
  } catch {
    // an archived or missing campaign: nothing to keep up to date
  }
}

onContext((context) => {
  const { campaign = null, screen = "" } = context ?? {};
  const turned = turns !== null && context?.turns !== turns;
  turns = context?.turns ?? null;
  if (!campaign) return;
  const opening = RUN_SESSION.test(screen) && !opened.has(screen);
  if (opening) opened.add(screen);
  // Clicking through turns: a sync still going is fresh enough, so they don't queue up.
  if (opening || (turned && !running)) sync(campaign);
});

/** The header button. */
onRequest(async ({ button, campaign }) => {
  if (button !== "refresh") throw new Error("Unknown button.");
  const results = await start(campaign);
  const failed = results.filter((r) => r.error);
  // The DM hears it here, so the next automatic sync doesn't say it again.
  for (const r of results) r.error ? failing.add(r.id) : failing.delete(r.id);
  if (failed.length) throw new Error(`Couldn't update ${names(failed)} from D&D Beyond. ${failed[0].error}`);
  await call("ui.notify", results.length ? "Characters updated." : "No characters here are linked to D&D Beyond.");
});
