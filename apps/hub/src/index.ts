import { createHubServer } from './server/app.js';

async function main(): Promise<void> {
  const hub = await createHubServer();

  const onSignal = (signal: string): void => {
    hub.app.log.info({ signal }, 'Graceful shutdown initiated');
    void hub
      .shutdown()
      .then(() => process.exit(0))
      .catch((err) => {
        hub.app.log.error({ err }, 'Error during shutdown');
        process.exit(1);
      });
  };

  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));

  await hub.app.listen({ port: hub.config.port, host: hub.config.host });
  hub.app.log.info(
    {
      port: hub.config.port,
      demoMode: hub.config.demoMode,
      allowedOrigins: hub.config.allowedOrigins,
    },
    'Blip hub listening',
  );
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
