// Entry point for the Pump.fun 6h Paper Sprint bot. The grader runs `node /bot/main.ts`;
// the replay shim in vendor/ owns the wire protocol and hands each batch to the strategy.

import { runBot } from './vendor/makefun-bot.ts';
import { createBot } from './strategy.ts';

await runBot(createBot());
