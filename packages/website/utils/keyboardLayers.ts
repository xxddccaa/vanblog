const activeLayers: string[] = [];

export const KEYBOARD_LAYER_SEARCH = "search";
export const KEYBOARD_LAYER_WORK_PLAYGROUND = "work-playground";

export function acquireKeyboardLayer(layer: string): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  activeLayers.push(layer);
  let released = false;

  return () => {
    if (released) {
      return;
    }
    released = true;
    const index = activeLayers.lastIndexOf(layer);
    if (index >= 0) {
      activeLayers.splice(index, 1);
    }
  };
}

export function isTopKeyboardLayer(layer: string): boolean {
  return activeLayers.length > 0 && activeLayers[activeLayers.length - 1] === layer;
}

export function hasKeyboardLayer(layer: string): boolean {
  return activeLayers.includes(layer);
}

export function resetKeyboardLayers(): void {
  activeLayers.length = 0;
}
