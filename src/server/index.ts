import { config } from './config.js';
import { createApp } from './app.js';
import { seedDemoData } from './seed.js';
import { BackgroundWorker } from './worker.js';

async function main() {
  const { app, store, agent, tmsClient } = createApp();
  const worker = new BackgroundWorker(store, agent, tmsClient);

  const server = app.listen(config.port, () => {
    console.log(`Dellivery NDR Rescue listening on http://localhost:${config.port}`);
    console.log(`  TMS mode     : ${config.useMockTms ? 'built-in mock sandbox (/v1/*)' : config.tmsBaseUrl}`);
    console.log(`  Eval hooks   : ${config.enableEvalHooks ? 'ENABLED (/api/eval/*)' : 'disabled'}`);
    const llmMode =
      config.openAiApiKey && config.geminiApiKey
        ? 'OpenAI -> Gemini'
        : config.openAiApiKey
          ? 'OpenAI'
          : config.geminiApiKey
            ? 'Gemini'
            : 'off (deterministic hybrid)';
    console.log(`  LLM fallback : ${llmMode}`);

    void seedDemoData(store, agent)
      .then((seeded) => {
        if (seeded > 0) {
          console.log(`[seed] Loaded ${seeded} pilot conversations from official dataset.`);
        }
        worker.start();
      })
      .catch((err) => {
        console.error('[seed] Failed to seed demo conversations:', err);
        worker.start();
      });
  });

  const shutdown = () => {
    worker.stop();
    server.close(() => {
      store.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
