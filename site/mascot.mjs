const characters = [
  { id: "blue-witch", name: "万圣高斯酱", mirror: true },
  { id: "bat-dress", name: "万圣诶嘿酱" },
  { id: "wolf-cape", name: "万圣呜哇君" },
  { id: "goto-eihei", name: "后藤诶嘿", animated: true, mirror: true },
  { id: "fanzhu-birthday", name: "跳舞诶嘿酱", animated: true, mirror: true },
  { id: "watermelon", name: "瓜神 · 泛式限定", photo: true },
  { id: "mask", name: "Deep Dark Funshiki", photo: true },
];

function imagePath(character, still = false) {
  return `assets/mascots/${character.name}${character.animated && still ? "-still" : ""}.webp`;
}

export const mascotPaths = characters.flatMap((character) =>
  character.animated ? [imagePath(character), imagePath(character, true)] : [imagePath(character)],
);

export function startMascot(root) {
  const portrait = root.querySelector(".mascot-portrait");
  const image = portrait.querySelector("img");
  const pin = root.querySelector(".mascot-pin");
  const restore = document.querySelector(".mascot-restore");
  const touchLayout = matchMedia("(hover: none)");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const storageKey = "eihei.mascot.pinned";
  let saved;
  let hidden = false;
  try {
    saved = localStorage.getItem(storageKey);
    hidden = localStorage.getItem("eihei.mascot.hidden") === "true";
  } catch { /* Storage can be unavailable. */ }
  let current = characters.find((character) => character.id === saved);
  let pinned = Boolean(current);
  let remaining = [];
  let timer;

  function randomCharacter() {
    if (!remaining.length) remaining = characters.filter((character) => character !== current);
    return remaining.splice(Math.floor(Math.random() * remaining.length), 1)[0];
  }

  function schedule() {
    clearTimeout(timer);
    if (!hidden && !pinned && !document.hidden && !reducedMotion.matches) {
      timer = setTimeout(() => {
        current = randomCharacter();
        render();
      }, 120_000);
    }
  }

  function render() {
    root.hidden = hidden;
    restore.hidden = !hidden;
    if (hidden) {
      clearTimeout(timer);
      return;
    }
    const path = new URL(imagePath(current, reducedMotion.matches), import.meta.url).href;
    if (image.getAttribute("src") !== path) image.src = path;
    image.classList.toggle("mascot-photo", Boolean(current.photo));
    image.classList.toggle("mascot-mirrored", Boolean(current.mirror));
    const action = touchLayout.matches ? "显示或收起看板操作" : "点击换一个";
    portrait.title = current.name;
    portrait.setAttribute("aria-label", `${current.name}，${action}`);
    pin.setAttribute("aria-pressed", String(pinned));
    pin.textContent = pinned ? "已固定" : "固定";
    pin.title = pinned ? "取消固定，恢复随机轮换" : `固定${current.name}`;
    schedule();
  }

  function savePin() {
    try {
      if (pinned) localStorage.setItem(storageKey, current.id);
      else localStorage.removeItem(storageKey);
    } catch { /* The current page still remembers the selection. */ }
  }

  function advance() {
    current = characters[(characters.indexOf(current) + 1) % characters.length];
    remaining = [];
    if (pinned) savePin();
    render();
  }

  function setControlsOpen(open) {
    root.classList.toggle("controls-open", open);
    if (touchLayout.matches) portrait.setAttribute("aria-expanded", String(open));
    else portrait.removeAttribute("aria-expanded");
  }

  function setHidden(value) {
    hidden = value;
    try {
      if (hidden) localStorage.setItem("eihei.mascot.hidden", "true");
      else localStorage.removeItem("eihei.mascot.hidden");
    } catch { /* The choice still applies until the next visit. */ }
    setControlsOpen(false);
    render();
    (hidden ? restore : portrait).focus({ preventScroll: true });
  }

  portrait.addEventListener("click", (event) => {
    if (touchLayout.matches || event.pointerType === "touch") {
      setControlsOpen(!root.classList.contains("controls-open"));
    } else {
      advance();
    }
  });
  document.addEventListener("pointerdown", (event) => {
    root.classList.remove("keyboard-controls");
    if (!root.contains(event.target)) setControlsOpen(false);
  });
  root.addEventListener("focusin", (event) => {
    if (event.target.matches(":focus-visible")) root.classList.add("keyboard-controls");
  });
  root.addEventListener("focusout", (event) => {
    if (!root.contains(event.relatedTarget)) root.classList.remove("keyboard-controls");
  });
  touchLayout.addEventListener("change", () => {
    setControlsOpen(false);
    render();
  });
  root.querySelector(".mascot-next").addEventListener("click", advance);
  root.querySelector(".mascot-hide").addEventListener("click", () => setHidden(true));
  restore.addEventListener("click", () => setHidden(false));
  pin.addEventListener("click", () => {
    pinned = !pinned;
    savePin();
    render();
  });
  reducedMotion.addEventListener("change", render);
  document.addEventListener("visibilitychange", schedule);
  current ??= randomCharacter();
  setControlsOpen(false);
  render();
}
