import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { Draft } from './ref/server/intake.ts';
console.log(JSON.stringify(betaZodOutputFormat(Draft), null, 1));
console.log(JSON.stringify(z.toJSONSchema(Draft, { target: 'draft-2020-12', io: 'output' }), null, 1));
