#!/usr/bin/env node
// Entry point for `npx town-tester`. The tester is written in TypeScript and
// runs through tsx, so there is no build step and app test files can be .ts.
import { register } from 'tsx/esm/api';

register();
await import('../scripts/cli.ts');
