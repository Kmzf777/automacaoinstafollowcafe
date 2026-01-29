import cron from 'node-cron';
import { runIngestionWorker } from './modules/ingestion/fetch-followers';
import { runSurveillanceWorker } from './modules/surveillance/check-activity';
import { runExecutionWorker } from './modules/engagement/message-sender';
import { initializeSession } from './core/ig-session';
import { createLogger } from './utils/logger';
import { env } from './config/env';

const logger = createLogger('orchestrator');

// Estado global para controle de execução
let isRunning = {
  ingestion: false,
  surveillance: false,
  execution: false,
};

/**
 * Wrapper seguro para executar workers sem overlap
 */
async function safeRun(
  name: keyof typeof isRunning,
  worker: () => Promise<void>
): Promise<void> {
  if (isRunning[name]) {
    logger.warn(`Worker ${name} já está em execução, pulando`);
    return;
  }

  isRunning[name] = true;
  try {
    await worker();
  } catch (error) {
    logger.error(`Erro no worker ${name}`, { error: String(error) });
  } finally {
    isRunning[name] = false;
  }
}

/**
 * Configura os cron jobs
 */
function setupCronJobs(): void {
  // CRON 1: Ingestion - A cada hora (minuto 0)
  // Busca novos seguidores e adiciona ao banco
  cron.schedule('0 * * * *', async () => {
    logger.info('Executando CRON: Ingestion');
    await safeRun('ingestion', runIngestionWorker);
  });

  // CRON 2: Surveillance - A cada 30 minutos
  // Verifica notificações de likes/comments
  cron.schedule('*/30 * * * *', async () => {
    logger.info('Executando CRON: Surveillance');
    await safeRun('surveillance', runSurveillanceWorker);
  });

  // CRON 3: Execution - A cada 15 minutos (apenas 08h-22h)
  // Envia DMs agendadas que já passaram do horário
  cron.schedule('*/15 8-22 * * *', async () => {
    logger.info('Executando CRON: Execution');
    await safeRun('execution', runExecutionWorker);
  });

  logger.info('Cron jobs configurados', {
    ingestion: 'A cada hora (minuto 0)',
    surveillance: 'A cada 30 minutos',
    execution: 'A cada 15 minutos (08h-22h)',
  });
}

/**
 * Execução inicial para validar configuração
 */
async function startup(): Promise<void> {
  logger.info('='.repeat(50));
  logger.info('Instagram Sniper - Sistema de Reciprocidade Orgânica');
  logger.info('='.repeat(50));
  logger.info('Configuração', {
    environment: env.NODE_ENV,
    timezone: env.TZ,
    username: env.IG_USERNAME,
    maxDMsPerDay: env.MAX_DMS_PER_DAY,
    hasProxy: !!env.IG_PROXY,
  });

  // Valida sessão do Instagram no startup
  logger.info('Validando sessão do Instagram...');
  await initializeSession();
  logger.info('Sessão validada com sucesso');
}

/**
 * Handlers para graceful shutdown
 */
function setupShutdownHandlers(): void {
  const shutdown = (signal: string) => {
    logger.info(`Recebido sinal ${signal}, encerrando...`);

    // Aguarda workers em execução
    const checkInterval = setInterval(() => {
      if (!isRunning.ingestion && !isRunning.surveillance && !isRunning.execution) {
        clearInterval(checkInterval);
        logger.info('Todos os workers finalizados, saindo');
        process.exit(0);
      }
    }, 1000);

    // Força saída após 30 segundos
    setTimeout(() => {
      logger.warn('Timeout de shutdown, forçando saída');
      process.exit(1);
    }, 30000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

/**
 * Função principal
 */
async function main(): Promise<void> {
  try {
    await startup();
    setupCronJobs();
    setupShutdownHandlers();

    logger.info('Sistema iniciado e aguardando execução dos cron jobs');
    logger.info('Pressione Ctrl+C para encerrar');

    // Execução inicial opcional (descomente para testar imediatamente)
    // logger.info('Executando ciclo inicial...');
    // await safeRun('ingestion', runIngestionWorker);
    // await safeRun('surveillance', runSurveillanceWorker);
    // await safeRun('execution', runExecutionWorker);
  } catch (error) {
    logger.error('Erro fatal na inicialização', { error: String(error) });
    process.exit(1);
  }
}

// Inicia o sistema
main();
