// Lets node:test import k6/index.js, whose k6/metrics import exists only inside the k6 binary.
import { register } from 'node:module';

register('./k6-hooks.ts', import.meta.url);
