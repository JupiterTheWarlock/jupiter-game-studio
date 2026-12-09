export const flagModes = {
  none: "无",
  wishlist: "已加入愿望单",
  owned: "已在库中",
};
const ribbons = {
  "store-small": "small_capsule_2x",
  "store-header": "header_2x",
  "store-main": "main_capsule_2x",
};
export function ribbonObservation(key) {
  if (Object.hasOwn(ribbons, key)) return "已实测 · 有丝带";
  if (["store-vertical", "library-capsule", "hero"].includes(key))
    return "已实测 · 无丝带";
  if (
    [
      "bundle",
      "library-header",
      "library-logo",
      "overrides",
      "page-background",
    ].includes(key)
  )
    return "未核实";
  return null;
}
const renders = new Map();
export function accountMode(selected, active) {
  return active && Object.hasOwn(flagModes, selected) ? selected : "none";
}
function load(src) {
  const im = new Image();
  im.src = src;
  return im.decode().then(() => im);
}
export function capsuleArt(img, slot) {
  const src = "/api/file?path=" + encodeURIComponent(slot.path);
  img.src = src;
  img.dataset.artPath = slot.path;
  const stamp = ribbons[slot.key];
  if (!stamp || slot.target !== "demo") return;
  const key = src + "|" + stamp;
  if (!renders.has(key))
    renders.set(
      key,
      Promise.all([load(src), load("steam/ribbon-" + stamp + ".png")]).then(
        ([art, ribbon]) => {
          const canvas = document.createElement("canvas");
          canvas.width = art.naturalWidth;
          canvas.height = art.naturalHeight;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(art, 0, 0);
          ctx.drawImage(
            ribbon,
            0,
            0,
            (ribbon.width * art.naturalWidth) / slot.size[0],
            (ribbon.height * art.naturalHeight) / slot.size[1],
          );
          return canvas.toDataURL("image/png");
        },
      ),
    );
  img.dataset.ribbon = "loading";
  renders
    .get(key)
    .then((url) => {
      img.src = url;
      img.dataset.ribbon = stamp;
    })
    .catch(() => {
      img.dataset.ribbon = "unavailable";
      renders.delete(key);
    });
}
export function accountFlag(node, mode, terms) {
  node.querySelector(":scope > .ds_flag")?.remove();
  node.classList.remove("ds_flagged", "ds_owned", "ds_wishlist");
  const account = mode.split("-").at(-1);
  if (account !== "owned" && account !== "wishlist") return;
  node.classList.add("ds_flagged", "ds_" + account);
  const flag = document.createElement("div");
  flag.className = "ds_flag ds_" + account + "_flag";
  flag.textContent = terms[account] + "\u00a0\u00a0";
  node.append(flag);
}
