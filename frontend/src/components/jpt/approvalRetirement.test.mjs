import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';

const src = new URL('../../', import.meta.url);
function productionFiles(directory) {
  return readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
    return entry.isDirectory() ? productionFiles(url) : /\.(?:jsx?|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [url] : [];
  });
}

test('retired approval implementation and all production consumers are absent', () => {
  assert.equal(existsSync(new URL('./DirectorApproval.jsx', import.meta.url)), false);
  for (const file of productionFiles(src)) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /DirectorApproval|ApprovalSubmit|ApprovalToast|requestDirector/, file.pathname);
  }
});

test('retained operational writes contain no director, approval or payroll mutation endpoint', () => {
  for (const path of [
    'pages/BL/BillDriverOperations.jsx', 'pages/Shipments/DriverOperations.jsx',
    'pages/BL/DriverDispatch.jsx', 'pages/BL/OperationalCostTable.jsx',
  ]) {
    assert.doesNotMatch(readFileSync(new URL(path, src), 'utf8'), /api\.(?:post|put|patch|delete)\([^\n]*(?:\/director|\/approvals|\/payroll)/, path);
  }
});
