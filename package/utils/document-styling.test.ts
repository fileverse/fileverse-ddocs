import { describe, expect, it } from 'vitest';
import { getResponsiveThemeTextColor, getThemeStyle } from './document-styling';

const canvas = { light: '#FEE6EF', dark: '#45031b' };

describe('getThemeStyle', () => {
  it('uses the dark value for Dark Dark', () => {
    expect(getThemeStyle(canvas, 'theme-ultra-dark')).toBe('#45031b');
  });

  it('prefers a value stored for Dark Dark itself', () => {
    expect(
      getThemeStyle(
        { ...canvas, 'theme-ultra-dark': '#111111' },
        'theme-ultra-dark',
      ),
    ).toBe('#111111');
  });

  it.each(['light', 'theme-sepia', 'theme-green'] as const)(
    'keeps the light value for %s',
    (theme) => {
      expect(getThemeStyle(canvas, theme)).toBe('#FEE6EF');
    },
  );
});

describe('getResponsiveThemeTextColor', () => {
  it('keeps the dark text color on Dark Dark', () => {
    expect(
      getResponsiveThemeTextColor(
        { light: '#4C112F', dark: '#daffcc' },
        'theme-ultra-dark',
      ),
    ).toBe('#daffcc');
  });

  it('flips hard black to white on Dark Dark', () => {
    expect(getResponsiveThemeTextColor('#000000', 'theme-ultra-dark')).toBe(
      '#FFFFFF',
    );
  });
});
