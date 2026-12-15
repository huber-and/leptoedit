import { invoke } from '@tauri-apps/api/core';

/**
 * Installed fixed-width fonts. The flag for it in the font files is unreliable, it is missing even in
 * Monaco, so the widths are measured. That also leaves out fonts the WebView cannot use.
 */
export async function monospaceFonts(): Promise<string[]> {
  const families = await invoke<string[]>('font_families');
  const context = document.createElement('canvas').getContext('2d')!;
  return families.filter((family) => {
    // The fallback is proportional, so a font without these letters fails the test.
    context.font = `40px "${family.replace(/["\\]/g, '')}", serif`;
    const [narrow, ...wide] = ['iiii', 'WWWW', 'm0.l'].map((text) => context.measureText(text).width);
    return wide.every((width) => Math.abs(width - narrow!) < 0.5);
  });
}
