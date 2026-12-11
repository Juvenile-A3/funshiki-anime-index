export const backgroundPaths = [
  "jk-eihei",
  "life-goes-on",
  "ssss-dynazenon",
  "getting-excited",
  "five-million",
  "stop-being-wuwa",
  "whirlwind-ranger",
  "fanzhu-cooking",
  "fanzhu-birthday",
  "frieren",
].map((name) => `assets/backgrounds/${name}.webp`);

const rotationDelay = 60_000;

export function startBackgroundRotation(background) {
  const [firstLayer, secondLayer] = background.children;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let remaining = [];
  let currentPath;
  let currentLayer;
  let preload;
  let timer;
  let countdownStarted;
  let remainingDelay = 0;

  async function loadNext() {
    if (!remaining.length) remaining = backgroundPaths.filter((path) => path !== currentPath);
    while (remaining.length) {
      const [path] = remaining.splice(Math.floor(Math.random() * remaining.length), 1);
      const image = new Image();
      image.alt = "";
      if (currentLayer) image.fetchPriority = "low";
      image.src = new URL(path, import.meta.url).href;
      try {
        await image.decode();
      } catch {
        continue;
      }
      return { path, image };
    }
    return null;
  }

  async function showNext() {
    const pending = preload ??= loadNext();
    const next = await pending;
    if (preload !== pending || document.hidden || (currentLayer && reducedMotion.matches)) return;
    preload = undefined;
    if (next) {
      const layer = currentLayer === firstLayer ? secondLayer : firstLayer;
      layer.replaceChildren(next.image);
      layer.classList.remove("is-previous");
      layer.classList.add("is-visible");
      currentLayer?.classList.replace("is-visible", "is-previous");
      currentLayer = layer;
      currentPath = next.path;
    }
    remainingDelay = rotationDelay;
    updateRotation();
  }

  function updateRotation() {
    if (document.hidden || reducedMotion.matches) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
        remainingDelay = Math.max(0, remainingDelay - (performance.now() - countdownStarted));
      }
      if (!document.hidden && !currentLayer && remainingDelay === 0) void showNext();
      return;
    }
    if (remainingDelay === 0) {
      void showNext();
      return;
    }
    if (timer !== undefined) return;

    preload ??= loadNext();
    countdownStarted = performance.now();
    timer = setTimeout(() => {
      timer = undefined;
      remainingDelay = 0;
      updateRotation();
    }, remainingDelay);
  }

  document.addEventListener("visibilitychange", updateRotation);
  reducedMotion.addEventListener("change", updateRotation);
  updateRotation();
}
