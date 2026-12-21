/**
 * The Mike edge function keeps its own list of state codes (it cannot import
 * from src/). This test keeps that list in step with POLICE_PRO_NUMBERS.
 */
import * as fs from 'fs';
import * as path from 'path';
import { POLICE_PRO_NUMBERS } from '../../src/data/policeNumbers';

describe('mike-chat contract state codes', () => {
  it('match POLICE_PRO_NUMBERS exactly', () => {
    const file = path.join(__dirname, '../../supabase/functions/mike-chat/contract.ts');
    const source = fs.readFileSync(file, 'utf8');
    const block = /STATE_CODES[^=]*=\s*\[([^\]]*)\]/.exec(source);
    expect(block).not.toBeNull();
    const serverCodes = Array.from(block![1].matchAll(/"([A-Z]{2})"/g)).map(m => m[1]);
    const appCodes = POLICE_PRO_NUMBERS.map(p => p.stateCode);
    expect([...serverCodes].sort()).toEqual([...appCodes].sort());
  });
});
