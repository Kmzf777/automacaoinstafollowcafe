import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  TZ: z.string().default('America/Sao_Paulo'),

  // Instagram
  IG_USERNAME: z.string().min(1, 'IG_USERNAME é obrigatório'),
  IG_PASSWORD: z.string().min(1, 'IG_PASSWORD é obrigatório'),
  IG_PROXY: z.string().optional(),

  // Supabase
  SUPABASE_URL: z.string().url('SUPABASE_URL deve ser uma URL válida'),
  SUPABASE_KEY: z.string().min(1, 'SUPABASE_KEY é obrigatório'),

  // OpenAI
  OPENAI_API_KEY: z.string().min(1, 'OPENAI_API_KEY é obrigatório'),

  // Safety
  MAX_DMS_PER_DAY: z.coerce.number().min(1).max(100).default(40),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Erro nas variáveis de ambiente:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

export type Env = z.infer<typeof envSchema>;
