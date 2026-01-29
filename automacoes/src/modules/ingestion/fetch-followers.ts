import { supabase } from '../../config/supabase';
import { ig, initializeSession, withSession } from '../../core/ig-session';
import { apiDelay } from '../../core/delays';
import { createLogger } from '../../utils/logger';
import type { LeadInsert, Lead } from '../../types/database.types';

const logger = createLogger('ingestion');

interface FollowerInfo {
  pk: number;
  username: string;
  full_name: string;
  profile_pic_url: string;
}

/**
 * Busca os seguidores mais recentes da conta logada
 * Limita a 100 por execução para evitar rate limiting
 */
async function fetchRecentFollowers(limit: number = 100): Promise<FollowerInfo[]> {
  return withSession(async (client) => {
    const user = await client.account.currentUser();
    const followersFeed = client.feed.accountFollowers(user.pk);

    const followers: FollowerInfo[] = [];
    let page = 0;
    const maxPages = Math.ceil(limit / 50);

    while (followers.length < limit && page < maxPages) {
      const batch = await followersFeed.items();

      for (const follower of batch) {
        if (followers.length >= limit) break;

        followers.push({
          pk: Number(follower.pk),
          username: follower.username,
          full_name: follower.full_name || '',
          profile_pic_url: follower.profile_pic_url || '',
        });
      }

      if (!followersFeed.isMoreAvailable()) break;

      page++;
      if (page < maxPages) {
        await apiDelay();
      }
    }

    return followers;
  });
}

/**
 * Filtra seguidores que já existem no banco de dados
 */
async function filterNewFollowers(followers: FollowerInfo[]): Promise<FollowerInfo[]> {
  const pks = followers.map((f) => f.pk);

  const { data: existing } = await supabase
    .from('leads')
    .select('instagram_pk')
    .in('instagram_pk', pks);

  const existingData = existing as Array<{ instagram_pk: number }> | null;
  const existingPks = new Set(existingData?.map((e) => e.instagram_pk) || []);

  return followers.filter((f) => !existingPks.has(f.pk));
}

/**
 * Busca a bio de um usuário específico
 */
async function fetchUserBio(pk: number): Promise<string | null> {
  try {
    const userInfo = await ig.user.info(pk);
    return userInfo.biography || null;
  } catch (error) {
    logger.warn('Falha ao buscar bio', { pk, error: String(error) });
    return null;
  }
}

/**
 * Insere novos seguidores no banco de dados
 */
async function insertNewFollowers(followers: FollowerInfo[]): Promise<number> {
  if (followers.length === 0) return 0;

  const leads: LeadInsert[] = [];

  for (const follower of followers) {
    // Busca bio com delay entre requisições
    const bio = await fetchUserBio(follower.pk);
    await apiDelay();

    leads.push({
      instagram_pk: follower.pk,
      username: follower.username,
      full_name: follower.full_name || null,
      bio_text: bio,
      profile_pic_url: follower.profile_pic_url || null,
      status: 'PENDING',
    });
  }

  const { error, data } = await supabase.from('leads').insert(leads).select();

  if (error) {
    logger.error('Erro ao inserir leads', { error: error.message });
    return 0;
  }

  const insertedData = data as Lead[] | null;
  return insertedData?.length || 0;
}

/**
 * Atualiza métricas diárias
 */
async function updateDailyMetrics(newFollowers: number): Promise<void> {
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
      .update({ new_followers: existingData.new_followers + newFollowers })
      .eq('date', today);
  } else {
    await supabase
      .from('daily_metrics')
      .insert({ date: today, new_followers: newFollowers });
  }
}

/**
 * Função principal do worker de ingestão
 */
export async function runIngestionWorker(): Promise<void> {
  logger.info('Iniciando worker de ingestão');

  try {
    await initializeSession();

    // Busca seguidores recentes
    const followers = await fetchRecentFollowers(100);
    logger.info('Seguidores buscados', { count: followers.length });

    // Filtra apenas os novos
    const newFollowers = await filterNewFollowers(followers);
    logger.info('Novos seguidores filtrados', { count: newFollowers.length });

    if (newFollowers.length === 0) {
      logger.info('Nenhum novo seguidor para processar');
      return;
    }

    // Insere no banco com bios
    const inserted = await insertNewFollowers(newFollowers);
    logger.info('Leads inseridos', { count: inserted });

    // Atualiza métricas
    await updateDailyMetrics(inserted);

    logger.info('Worker de ingestão finalizado', { newLeads: inserted });
  } catch (error) {
    logger.error('Erro no worker de ingestão', { error: String(error) });
    throw error;
  }
}

// Execução direta para teste
if (require.main === module) {
  runIngestionWorker()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
