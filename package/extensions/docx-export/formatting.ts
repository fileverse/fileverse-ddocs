import { LineRuleType, type ISpacingProperties } from 'docx';
import { normalizeLineHeight } from '../../utils/typography';
import { DEFAULT_LINE_HEIGHT } from '../line-height';

export const pxToTwips = (px: number) => Math.round(px * 15);

export const fontSizeInHalfPoints = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?(?:px|pt)$/.test(value))
    return undefined;
  return Math.max(
    1,
    Math.round(parseFloat(value) * (value.endsWith('px') ? 1.5 : 2)),
  );
};

// The editor stores points for margins and CSS lengths/ratios for line height.
// Word uses twips for point lengths and 240ths of a single line for multiples.
export function docxSpacing(
  attrs: Record<string, unknown>,
  defaultAfter: number,
  defaultHeight = DEFAULT_LINE_HEIGHT,
): ISpacingProperties {
  const pointValue = (value: unknown, fallback: number) =>
    Math.round(
      (typeof value === 'number' && Number.isFinite(value)
        ? Math.max(0, value)
        : fallback) * 20,
    );
  const base = {
    before: pointValue(attrs.spaceBefore, 0),
    after: pointValue(attrs.spaceAfter, defaultAfter),
  };
  const value =
    normalizeLineHeight(
      typeof attrs.lineHeight === 'string' ? attrs.lineHeight : null,
    ) ?? defaultHeight;
  const n = parseFloat(value);
  if (!Number.isFinite(n) || n <= 0) return base;
  if (/^\d+(?:\.\d+)?%$/.test(value)) {
    // dDocs' CSS line-height uses 120% font size for a single line.
    return { ...base, line: Math.round(n * 2), lineRule: LineRuleType.AUTO };
  }
  if (/^\d+(?:\.\d+)?(?:px|pt)$/.test(value)) {
    return {
      ...base,
      line: value.endsWith('px') ? pxToTwips(n) : Math.round(n * 20),
      lineRule: LineRuleType.AT_LEAST,
    };
  }
  return base;
}
