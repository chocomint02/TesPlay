import type { CSSProperties } from 'react';
import type { SubtitleStyle } from './types';
import { defaultSubtitleStyle } from './player-preferences';

/** CSS custom properties read by .styled-captions. */
export function subtitleStyleVariables(value?: Partial<SubtitleStyle> | null): CSSProperties {
  const style = { ...defaultSubtitleStyle, ...value };
  return {
    '--caption-scale': String(style.size / 100),
    '--caption-color': style.textColor,
    '--caption-background': `rgba(0, 0, 0, ${style.backgroundOpacity / 100})`,
    '--caption-shadow': style.outline ? '0 0 2px #000, 0 0 2px #000, 0 1px 3px #000, 0 0 6px rgba(0,0,0,.8)' : '0 1px 2px rgba(0,0,0,.6)',
    '--caption-weight': style.bold ? '700' : '500',
    '--caption-bottom': `${style.bottomOffset}%`,
  } as CSSProperties;
}
