import { describe, it, expect } from 'vitest';
import { getSchema, type AnyExtension } from '@tiptap/core';
import { getHeadlessExtensions } from '../hooks/use-headless-editor';
import { buildHeadlessStageExtensions } from './stage-extensions';

const names = (extensions: AnyExtension[]) => {
  const schema = getSchema(extensions);
  return {
    nodes: Object.keys(schema.nodes).sort(),
    marks: Object.keys(schema.marks).sort(),
  };
};

describe.each([1, 2] as const)(
  'buildHeadlessStageExtensions (v%i)',
  (schemaVersion) => {
    it('has every node and mark of the headless set', () => {
      const stage = names(buildHeadlessStageExtensions({ schemaVersion }));
      const headless = names(
        getHeadlessExtensions({
          schemaVersion,
          optionalExtensions: ['comment'],
        }),
      );
      expect(stage.nodes).toEqual(headless.nodes);
      expect(stage.marks).toEqual(headless.marks);
    });

    it('includes Pagination and no Collaboration', () => {
      const list = buildHeadlessStageExtensions({ schemaVersion }).map(
        (e) => e.name,
      );
      expect(list).toContain('pagination');
      expect(
        list.some((n) => n.toLowerCase().startsWith('collaboration')),
      ).toBe(false);
    });
  },
);
