import { supabase } from '../../config/supabase';
import { ig, initializeSession, withSession } from '../../core/ig-session';
import { calculateSniperTime, apiDelay } from '../../core/delays';
import { createLogger } from '../../utils/logger';
import type { InteractionType, Lead } from '../../types/database.types';

const logger = createLogger('surveillance');

interface ActivityItem {
  type: number;
  user: {
    pk: number;
    username: string;
  };
  media?: {
    pk: string;
  };
  timestamp: number;
}

/**
 * Mapeia o tipo numérico da atividade para string
 */
function mapActivityType(type: number): InteractionType | null {
  switch (type) {
    case 1:
      return 'like';
    case 2:
      return 'comment';
    case 3:
      return 'mention';
    case 12:
      return 'story_view';
    default:
      return null;
  }
}

/**
 * Busca atividades recentes (notificações de likes, comments, etc)
 */
async function fetchRecentActivity(): Promise<ActivityItem[]> {
  return withSession(async (client) => {
    const newsFeed = client.feed.news();
    const items = await newsFeed.items();

    // Filtra apenas interações relevantes (likes e comments)
    const relevantActivities: ActivityItem[] = [];

    for (const item of items) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const activity = item as any;

      if (activity.user && activity.type) {
        const interactionType = mapActivityType(activity.type);

        if (interactionType === 'like' || interactionType === 'comment') {
          relevantActivities.push({
            type: activity.type,
            user: {
              pk: Number(activity.user.pk),
              username: activity.user.username,
            },
            media: activity.media ? { pk: String(activity.media.pk) } : undefined,
            timestamp: activity.timestamp || Math.floor(Date.now() / 1000),
          });
        }
      }
    }

    return relevantActivities;
  });
}

/**
 * Busca leads pendentes que correspondem às atividades detectadas
 */
async function matchActivitiesWithLeads(
  activities: ActivityItem[]
): Promise<{ lead_id: string; activity: ActivityItem }[]> {
  const userPks = activities.map((a) => a.user.pk);

  const { data: pendingLeads } = await supabase
    .from('leads')
    .select('id, instagram_pk, username')
    .eq('status', 'PENDING')
    .in('instagram_pk', userPks);

  const leadsData = pendingLeads as Array<{
    id: string;
    instagram_pk: number;
    username: string;
  }> | null;

  if (!leadsData || leadsData.length === 0) {
    return [];
  }

  const leadsByPk = new Map(leadsData.map((l) => [l.instagram_pk, l]));
  const matches: { lead_id: string; activity: ActivityItem }[] = [];

  for (const activity of activities) {
    const lead = leadsByPk.get(activity.user.pk);
    if (lead) {
      matches.push({ lead_id: lead.id, activity });
    }
  }

  return matches;
}

/**
 * Agenda o envio de DM para leads qualificados
 */
async function scheduleQualifiedLeads(
  matches: { lead_id: string; activity: ActivityItem }[]
): Promise<number> {
  let scheduled = 0;

  for (const match of matches) {
    const scheduledTime = calculateSniperTime();
    const interactionType = mapActivityType(match.activity.type);

    const { error } = await supabase
      .from('leads')
      .update({
        status: 'SCHEDULED',
        interaction_detected_at: new Date().toISOString(),
        interaction_type: interactionType,
        interaction_media_id: match.activity.media?.pk || null,
        scheduled_to_send_at: scheduledTime.toISOString(),
      })
      .eq('id', match.lead_id);

    if (error) {
      logger.error('Erro ao agendar lead', {
        leadId: match.lead_id,
        error: error.message,
      });
    } else {
      logger.info('Lead agendado', {
        leadId: match.lead_id,
        username: match.activity.user.username,
        scheduledFor: scheduledTime.toISOString(),
        interactionType,
      });
      scheduled++;
    }

    await apiDelay();
  }

  return scheduled;
}

/**
 * Atualiza métricas diárias
 */
async function updateDailyMetrics(interactionsDetected: number): Promise<void> {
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
        interactions_detected: existingData.interactions_detected + interactionsDetected,
      })
      .eq('date', today);
  } else {
    await supabase
      .from('daily_metrics')
      .insert({ date: today, interactions_detected: interactionsDetected });
  }
}

/**
 * Expira leads antigos sem interação (30+ dias)
 */
async function expireOldLeads(): Promise<number> {
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const { data, error } = await supabase
    .from('leads')
    .update({ status: 'EXPIRED' })
    .eq('status', 'PENDING')
    .lt('followed_at', thirtyDaysAgo.toISOString())
    .select();

  if (error) {
    logger.error('Erro ao expirar leads', { error: error.message });
    return 0;
  }

  const expiredData = data as Lead[] | null;
  if (expiredData && expiredData.length > 0) {
    logger.info('Leads expirados', { count: expiredData.length });
  }

  return expiredData?.length || 0;
}

/**
 * Função principal do worker de vigilância
 */
export async function runSurveillanceWorker(): Promise<void> {
  logger.info('Iniciando worker de vigilância');

  try {
    await initializeSession();

    // Busca atividades recentes
    const activities = await fetchRecentActivity();
    logger.info('Atividades detectadas', { count: activities.length });

    if (activities.length === 0) {
      logger.info('Nenhuma atividade relevante encontrada');
      return;
    }

    // Cruza com leads pendentes
    const matches = await matchActivitiesWithLeads(activities);
    logger.info('Matches encontrados', { count: matches.length });

    if (matches.length > 0) {
      // Agenda os leads qualificados
      const scheduled = await scheduleQualifiedLeads(matches);
      logger.info('Leads agendados', { count: scheduled });

      // Atualiza métricas
      await updateDailyMetrics(scheduled);
    }

    // Expira leads antigos periodicamente
    await expireOldLeads();

    logger.info('Worker de vigilância finalizado');
  } catch (error) {
    logger.error('Erro no worker de vigilância', { error: String(error) });
    throw error;
  }
}

// Execução direta para teste
if (require.main === module) {
  runSurveillanceWorker()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
