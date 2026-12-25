declare module 'wavedrom' {
  export interface WaveDromModule {
    waveSkin: Record<string, unknown>;
    onml: { stringify: (node: unknown) => string };
    renderAny: (index: number, source: unknown, skin: unknown) => unknown;
  }

  const wavedrom: WaveDromModule;
  export default wavedrom;
  export const waveSkin: WaveDromModule['waveSkin'];
  export const onml: WaveDromModule['onml'];
  export const renderAny: WaveDromModule['renderAny'];
}

declare module 'wavedrom/skins/dark.js' {
  const darkSkin: Record<string, unknown>;
  export default darkSkin;
}
