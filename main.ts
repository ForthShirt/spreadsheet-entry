import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const here = join(__dirname);
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const inp = process.env.MAKEFUN_INPUT_DIR ?? '/input';
execFileSync('python3', [join(here, 'sheet.py'), inp, out], { stdio: 'inherit' });
