// Entrypoint the grader runs: `node main.ts`. Speaks the replay protocol over stdin/stdout via the vendored shim.
import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

const strategy = createStrategy();

await runBot({
  onBatch(state, batch) {
    return strategy.onBatch(state, batch);
  },
});
