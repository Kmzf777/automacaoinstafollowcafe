import { supabase } from '../../config/supabase';
import { ig, initializeSession, withSession } from '../../core/ig-session';
import { dmDelay, isWithinOperatingHours } from '../../core/delays';
import { analyzeBio, generatePersonalizedMessage } from './bio-analyst';
import { createLogger } from '../../utils/logger';
import { env } from '../../config/env';
import type { Lead, InteractionType } from '../../types/database.types';
import PQueue from 'p-queue';

const logger = createLogger('message-sender');

// Fila com concorrência 1 para evitar spam
const queue = new PQueue({ concurrency: 1 });

/**
 * Busca leads agendados que estão prontos para envio
 */
async function fetchScheduledLeads(): Promise<Lead[]> {
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from('leads')
    .select('*')
    .eq('status', 'SCHEDULED')
    .lte('scheduled_to_send_at', now)
    .order('scheduled_to_send_at', { ascending: true })
    .limit(env.MAX_DMS_PER_DAY);

  if (error) {
    logger.error('Erro ao buscar leads agendados', { error: error.message });
    return [];
  }

  return (data as Lead[]) || [];
}

/**
 * Verifica quantas DMs já foram enviadas hoje
 */
async function getDMsSentToday(): Promise<number> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const { count, error } = await supabase
    .from('leads')
    .select('*', { count: 'exact', head: true })
    .eq('status', 'SENT')
    .gte('sent_at', today.toISOString());

  if (error) {
    logger.error('Erro ao contar DMs enviadas', { error: error.message });
    return 0;
  }

  return count || 0;
}

/**
 * Envia DM para um usuário específico
 */
async function sendDirectMessage(
  userPk: number,
  message: string
): Promise<boolean> {
  return withSession(async (client) => {
    try {
      const thread = client.entity.directThread([userPk.toString()]);
      await thread.broadcastText(message);
      return true;
    } catch (error) {
      logger.error('Erro ao enviar DM', {
        userPk,
        error: String(error),
      });
      return false;
    }
  });
}

/**
 * Processa um lead individual
 */
async function processLead(lead: Lead): Promise<boolean> {
  logger.info('Processando lead', {
    id: lead.id,
    username: lead.username,
    interactionType: lead.interaction_type,
  });

  try {
    // Analisa a bio
    const bioAnalysis = await analyzeBio(lead.bio_text);

    // Gera mensagem personalizada
    const message = await generatePersonalizedMessage({
      username: lead.username,
      fullName: lead.full_name,
      bio: lead.bio_text,
      detectedCity: bioAnalysis.detectedCity,
      interactionType: (lead.interaction_type as InteractionType) || 'like',
    });

    // Envia a DM
    const sent = await sendDirectMessage(lead.instagram_pk, message);

    if (sent) {
      // Atualiza lead como enviado
      await supabase
        .from('leads')
        .update({
          status: 'SENT',
          sent_at: new Date().toISOString(),
          detected_city: bioAnalysis.detectedCity,
          generated_message: message,
        })
        .eq('id', lead.id);

      logger.info('DM enviada com sucesso', {
        username: lead.username,
        messageLength: message.length,
      });

      return true;
    } else {
      // Incrementa contador de retry
      const newRetryCount = (lead.retry_count || 0) + 1;

      if (newRetryCount >= 3) {
        // Marca como erro após 3 tentativas
        await supabase
          .from('leads')
          .update({
            status: 'ERROR',
            error_message: 'Falha após 3 tentativas de envio',
            retry_count: newRetryCount,
          })
          .eq('id', lead.id);

        logger.error('Lead marcado como erro após 3 tentativas', {
          username: lead.username,
        });
      } else {
        // Incrementa retry e mantém agendado
        await supabase
          .from('leads')
          .update({
            retry_count: newRetryCount,
          })
          .eq('id', lead.id);

        logger.warn('Tentativa falhou, retry agendado', {
          username: lead.username,
          retryCount: newRetryCount,
        });
      }

      return false;
    }
  } catch (error) {
    logger.error('Erro ao processar lead', {
      id: lead.id,
      error: String(error),
    });

    await supabase
      .from('leads')
      .update({
        status: 'ERROR',
        error_message: String(error),
      })
      .eq('id', lead.id);

    return false;
  }
}

/**
 * Atualiza métricas diárias
 */
async function updateDailyMetrics(sent: number, failed: number): Promise<void> {
  const today = new Date().toISOString().split('T')[0];

  const { data: existing } = await supabase
    .from('daily_metrics')
    .select('*')
    .eq('date', today)
    .single();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const existingData = existing as any;

  if (existingData) {
    await supabase
      .from('daily_metrics')
      .update({
        dms_sent: existingData.dms_sent + sent,
        dms_failed: existingData.dms_failed + failed,
      })
      .eq('date', today);
  } else {
    await supabase
      .from('daily_metrics')
      .insert({
        date: today,
        dms_sent: sent,
        dms_failed: failed,
      });
  }
}

/**
 * Função principal do worker de envio
 */
export async function runExecutionWorker(): Promise<void> {
  logger.info('Iniciando worker de execução');

  // Verifica se está dentro da janela de operação
  if (!isWithinOperatingHours()) {
    logger.info('Fora da janela de operação (08h-22h), pulando execução');
    return;
  }

  try {
    await initializeSession();

    // Verifica limite diário
    const sentToday = await getDMsSentToday();
    const remaining = env.MAX_DMS_PER_DAY - sentToday;

    if (remaining <= 0) {
      logger.info('Limite diário de DMs atingido', {
        limit: env.MAX_DMS_PER_DAY,
        sent: sentToday,
      });
      return;
    }

    // Busca leads agendados
    const leads = await fetchScheduledLeads();
    const leadsToProcess = leads.slice(0, remaining);

    logger.info('Leads para processar', {
      available: leads.length,
      willProcess: leadsToProcess.length,
      dailyRemaining: remaining,
    });

    if (leadsToProcess.length === 0) {
      logger.info('Nenhum lead para processar');
      return;
    }

    let successCount = 0;
    let failCount = 0;

    // Processa cada lead na fila
    for (const lead of leadsToProcess) {
      const success = await queue.add(async () => {
        const result = await processLead(lead);

        // Delay entre DMs
        await dmDelay();

        return result;
      });

      if (success) {
        successCount++;
      } else {
        failCount++;
      }
    }

    // Atualiza métricas
    await updateDailyMetrics(successCount, failCount);

    logger.info('Worker de execução finalizado', {
      processed: leadsToProcess.length,
      success: successCount,
      failed: failCount,
    });
  } catch (error) {
    logger.error('Erro no worker de execução', { error: String(error) });
    throw error;
  }
}

// Execução direta para teste
if (require.main === module) {
  runExecutionWorker()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
