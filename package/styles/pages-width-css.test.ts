import { readFileSync } from 'node:fs';
import path from 'node:path';
import postcss, { type AtRule, type Rule } from 'postcss';

const css = readFileSync(path.join(__dirname, 'editor.css'), 'utf8');
const root = postcss.parse(css);

const WIDTH_CONDITION = /width/;

const insideWidthCondition = (rule: Rule) => {
  let parent = rule.parent;
  while (parent && parent.type !== 'root') {
    if (
      parent.type === 'atrule' &&
      ['container', 'media'].includes((parent as AtRule).name) &&
      WIDTH_CONDITION.test((parent as AtRule).params)
    ) {
      return true;
    }
    parent = parent.parent;
  }
  return false;
};

// The narrow-editor iframe rules must not reach a Pages root: Pages layout
// must not follow the editor width.
describe('Pages layout ignores the editor width', () => {
  it('no width-conditioned iframe rule applies inside a Pages root', () => {
    const selectors: string[] = [];
    root.walkRules((rule) => {
      if (!insideWidthCondition(rule)) return;
      rule.selectors
        .filter((s) => /\.node-iframe\b[^,]*\biframe\b/.test(s))
        .forEach((s) => selectors.push(s));
    });
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) {
      expect(selector, selector).toContain(
        ":where(:not([data-page-mode='pages'] *))",
      );
    }
  });
});
