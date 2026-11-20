// Keeps the open campaign's D&D Beyond characters up to date: once every time a screen loads, and every 30 seconds
// while something live is shown (a running encounter or session) and the window is visible.
import { call, onContext } from "./koldron.js";
import { syncCampaign } from "./sync.js";

const LIVE_EVERY_MS = 30_000;
let campaign = null;
let timer = null;
let running = false;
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

async function sync() {
  if (running || !campaign || document.visibilityState === "hidden") return;
  running = true;
  const ran = campaign;
  try {
    tell(await syncCampaign(ran));
  } catch {
    // an archived or missing campaign: nothing to keep up to date
  } finally {
    running = false;
  }
  // Another campaign was opened meanwhile: its sync was skipped while this one ran.
  if (campaign !== ran) sync();
}

onContext((context) => {
  campaign = context?.campaign ?? null;
  clearInterval(timer);
  timer = null;
  if (!campaign) return;
  sync();
  if (context.live) timer = setInterval(sync, LIVE_EVERY_MS);
});
