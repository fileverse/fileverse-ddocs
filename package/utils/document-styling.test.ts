import { describe, expect, it } from 'vitest';
import { getResponsiveThemeTextColor, getThemeStyle } from './document-styling';

const canvas = { light: '#FEE6EF', dark: '#45031b' };

describe('getThemeStyle', () => {
  it('uses the dark value for Ultra Dark', () => {
    expect(getThemeStyle(canvas, 'theme-ultra-dark')).toBe('#45031b');
  });

  it('prefers a value stored for Ultra Dark itself', () => {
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
  it('keeps the dark text color on Ultra Dark', () => {
    expect(
      getResponsiveThemeTextColor(
        { light: '#4C112F', dark: '#daffcc' },
        'theme-ultra-dark',
      ),
    ).toBe('#daffcc');
  });

  it('flips hard black to white on Ultra Dark', () => {
    expect(getResponsiveThemeTextColor('#000000', 'theme-ultra-dark')).toBe(
      '#FFFFFF',
    );
  });
});
