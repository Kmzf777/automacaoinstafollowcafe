import { createClient, SupabaseClient as SupabaseClientType } from '@supabase/supabase-js';
import { env } from './env';

// Cliente sem tipagem genérica para evitar problemas de compatibilidade
export const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_KEY);

export type SupabaseClient = SupabaseClientType;
