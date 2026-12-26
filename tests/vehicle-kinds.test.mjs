// The kind of vehicle in an owner's own words wins over a wrong pick from the list, and a right pick stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

test('a vehicle filed under the wrong kind takes the kind the owner wrote', async () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kinds-')), 'setuplists.mjs');
  await build({ entryPoints: ['worker/src/ops/setuplists.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
  const { unitType } = await import(out), types = [{ code: 'van', label: 'Van' }, { code: 'pickup', label: 'Pickup' }], short = x => String(x ?? '');
  assert.equal(unitType('van', 'Dump truck', types, ['Dump truck'], short), 'Dump truck');
  assert.equal(unitType('van', 'Excavator, tracked', types, [], short), null);   // nothing fits: the review asks
  assert.equal(unitType('pickup', 'Half ton', types, [], short), 'pickup');
});
