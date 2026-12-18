import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Tooling dependencies belong to the frontend package, not application runtime.
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { isAlias, isMap, isScalar, isSeq, parseDocument } = require('yaml');

const releaseActions = new Set([
  'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683',
  'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
  'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
]);

export function assertWorkflowActionPolicy(file, source) {
  const check = (condition, reason) => assert.ok(condition, `${file}: unapproved action: ${reason}`);
  const document = parseDocument(source, { uniqueKeys: true, merge: false, version: '1.2' });
  check(document.errors.length === 0 && document.warnings.length === 0, 'invalid or ambiguous YAML');
  check(document.directives.yaml.version === '1.2', 'unsupported YAML version');
  check(isMap(document.contents), 'workflow must be a mapping');

  function walk(node, location = []) {
    if (node === null) return;
    check(location.length <= 100, 'YAML nesting is too deep');
    check(!isAlias(node) && !node.anchor && !node.tag, 'aliases, anchors and explicit tags are forbidden');
    if (isMap(node)) {
      for (const { key, value } of node.items) {
        check(isScalar(key) && typeof key.value === 'string', 'complex or non-string mapping key');
        walk(key, [...location, '<key>']);
        check(key.value !== '<<', 'merge mappings are forbidden');
        if (key.value === 'uses') {
          // Only a direct item of jobs.<job>.steps can import an action.
          check(location.length === 4 && location[0] === 'jobs'
            && typeof location[1] === 'string' && location[2] === 'steps'
            && Number.isInteger(location[3]), 'uses outside a job step');
          check(isScalar(value) && typeof value.value === 'string'
            && !['BLOCK_LITERAL', 'BLOCK_FOLDED'].includes(value.type), 'uses must be a single-line reference');
          const ref = value.value;
          const local = /^\.\/[\w./-]+$/.test(ref)
            && ref.slice(2).split('/').every(part => part && part !== '..' && part !== '.');
          check(local || (file === 'scmu-release.yml' && releaseActions.has(ref)), `uses: ${ref}`);
        }
        walk(value, [...location, key.value]);
      }
    } else if (isSeq(node)) {
      node.items.forEach((item, index) => walk(item, [...location, index]));
    } else {
      check(isScalar(node), 'unsupported YAML node');
    }
  }

  walk(document.contents);
}
