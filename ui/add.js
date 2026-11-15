// Add a D&D Beyond character, or (with a character in the context) change its link. The character is read from
// D&D Beyond first: a wrong link, a private character or D&D Beyond being unreachable shows why, and nothing is saved.
// Name, player and picture are set here when adding (D&D Beyond's name and picture when left empty); after that they're
// the app's, changed in its own form. D&D Beyond stays master of the numbers.
import { call, onContext, useTheme } from "./koldron.js";
import { sheet } from "./ddb.js";
import { fetchCharacter, linkKey, readLinks, statsOf, takePicture, writeLinks } from "./sync.js";

const $ = (id) => document.getElementById(id);
let campaign = null;
/** The linked character being edited, or null when adding one. */
let editing = null;
/** A character just added whose picture isn't saved yet (it failed): a retry saves it. */
let pictureOwed = null;

const fit = () => call("ui.setHeight", document.documentElement.scrollHeight).catch(() => {});

function showError(message) {
  $("error").textContent = message;
  $("error").hidden = !message;
  fit();
}

// ---- The picture: as the app's character form (CharacterForm.svelte, characters.ts) ----------------------------
/** The longest side of the square sent to the app (it shrinks it again to its own size). */
const SIDE = 1024;
const clamp01 = (n) => Math.min(1, Math.max(0, n));
/** A picked picture, while it can still be moved: `crop` is where the square sits, 0–1 across and down. */
let picked = null;
let drag = null;
const avatar = $("avatar");
const placeholder = avatar.innerHTML;

function showPicture() {
  avatar.classList.toggle("draggable", !!picked);
  avatar.classList.toggle("dragging", !!drag);
  $("remove").hidden = !picked;
  $("picture-note").hidden = !!picked;
  $("choose").textContent = picked ? "Change picture" : "Choose picture";
  if (!picked) {
    avatar.innerHTML = placeholder;
    avatar.style.backgroundImage = "";
    avatar.removeAttribute("role");
    avatar.removeAttribute("tabindex");
    return;
  }
  avatar.innerHTML = "";
  avatar.setAttribute("role", "slider");
  avatar.tabIndex = 0;
  avatar.style.backgroundImage = `url(${picked.url})`;
  avatar.style.backgroundPosition = `${picked.crop.x * 100}% ${picked.crop.y * 100}%`;
  const wide = picked.image.width >= picked.image.height;
  avatar.setAttribute("aria-valuenow", String(Math.round((wide ? picked.crop.x : picked.crop.y) * 100)));
  avatar.setAttribute("aria-valuetext", `${Math.round(picked.crop.x * 100)}% across, ${Math.round(picked.crop.y * 100)}% down`);
}

/** How far the picture sticks out of the square frame on screen, per axis (the longer side only). */
function overflow() {
  const { width: w, height: h } = picked.image;
  const size = avatar.clientWidth;
  return { x: w > h ? (size * w) / h - size : 0, y: h > w ? (size * h) / w - size : 0 };
}

avatar.addEventListener("pointerdown", (event) => {
  if (!picked) return;
  avatar.setPointerCapture(event.pointerId);
  drag = { x: event.clientX, y: event.clientY, crop: { ...picked.crop } };
  showPicture();
});
avatar.addEventListener("pointermove", (event) => {
  if (!drag || !picked) return;
  const over = overflow();
  // Dragging the picture right shows more of its left side.
  picked.crop = {
    x: over.x ? clamp01(drag.crop.x - (event.clientX - drag.x) / over.x) : picked.crop.x,
    y: over.y ? clamp01(drag.crop.y - (event.clientY - drag.y) / over.y) : picked.crop.y,
  };
  showPicture();
});
for (const end of ["pointerup", "pointercancel"]) avatar.addEventListener(end, () => ((drag = null), showPicture()));
avatar.addEventListener("keydown", (event) => {
  const step = 0.05;
  const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
  if (!move || !picked) return;
  event.preventDefault();
  picked.crop = { x: clamp01(picked.crop.x + move[0]), y: clamp01(picked.crop.y + move[1]) };
  showPicture();
});

$("choose").addEventListener("click", () => $("file").click());
$("remove").addEventListener("click", () => {
  picked?.image.close();
  picked = null;
  showPicture();
});
$("file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  showError("");
  try {
    const image = await createImageBitmap(file);
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    picked?.image.close();
    // Centred across and a quarter of the way down, where faces usually are.
    picked = { image, url, crop: { x: 0.5, y: 0.25 } };
    showPicture();
  } catch {
    showError("Use a PNG, JPG, WebP or GIF picture.");
  }
});

/** The square at the crop, as JPEG bytes. */
async function croppedPicture() {
  const { image, crop } = picked;
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(side, SIDE);
  canvas.getContext("2d").drawImage(image, (image.width - side) * crop.x, (image.height - side) * crop.y, side, side, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("Couldn't read that picture.");
  return blob.arrayBuffer();
}

// ---- The form ------------------------------------------------------------------------------------------------
onContext(async (context) => {
  campaign = context?.campaign ?? null;
  editing = null;
  if (context?.character) {
    const [characters, links] = await Promise.all([call("characters.list", campaign), readLinks()]);
    editing = characters.find((c) => c.id === context.character) ?? null;
    $("link").value = links[linkKey(campaign, context.character)]?.link ?? "";
    // Only the link: name, player and picture are changed in the app's own form.
    document.querySelector(".identity").hidden = true;
    $("save").textContent = "Save";
  }
  fit();
  $("link").focus();
});

$("cancel").addEventListener("click", () => call("ui.close"));
// Focus is in this frame, so the app's dialog doesn't see Escape: close it from here.
addEventListener("keydown", (event) => event.key === "Escape" && call("ui.close"));

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const link = $("link").value.trim();
  const name = $("name").value.trim();
  if (!campaign) return showError("Open a campaign first.");
  if (!link) return showError("Paste the character's share link.");
  $("save").disabled = true;
  showError("");
  try {
    const data = await fetchCharacter(link);
    const links = await readLinks();
    const adding = !editing;
    const saved = adding
      ? await call("characters.save", campaign, {
          ...sheet(data),
          ...(name ? { name } : {}),
          id: "",
          player: $("player").value.trim(),
          onHome: false,
          createdAt: 0,
          updatedAt: 0,
          linked: null,
        })
      : await call("characters.save", campaign, { ...editing, ...(await statsOf(data)) });
    // Saved already: link it and edit it from here on, so a failed picture can be tried again without a second
    // character (as the app's own form does).
    links[linkKey(campaign, saved.id)] = { link };
    await writeLinks(links);
    editing = saved;
    if (adding) pictureOwed = saved.id;
    if (pictureOwed === saved.id) {
      if (picked) await call("characters.setPicture", campaign, saved.id, await croppedPicture());
      else await takePicture(campaign, saved.id, data);
      pictureOwed = null;
    }
    await call("ui.close");
  } catch (e) {
    showError(e.message);
    $("save").disabled = false;
  }
});

showPicture();
useTheme().then(fit);
