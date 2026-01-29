import { openai } from '../../config/openai';
import { createLogger } from '../../utils/logger';
import type { InteractionType } from '../../types/database.types';

const logger = createLogger('bio-analyst');

interface BioAnalysis {
  detectedCity: string | null;
  context: string[];
}

interface MessageContext {
  username: string;
  fullName: string | null;
  bio: string | null;
  detectedCity: string | null;
  interactionType: InteractionType;
}

// Cidades atendidas pelo negócio
const SUPPORTED_CITIES = [
  'são paulo',
  'sp',
  'rio de janeiro',
  'rj',
  'belo horizonte',
  'bh',
  'curitiba',
  'brasília',
  'salvador',
  'fortaleza',
  'campinas',
  'porto alegre',
  'recife',
  'goiânia',
];

/**
 * Analisa a bio do usuário para extrair cidade e contexto
 */
export async function analyzeBio(bio: string | null): Promise<BioAnalysis> {
  if (!bio || bio.trim().length === 0) {
    return { detectedCity: null, context: [] };
  }

  const bioLower = bio.toLowerCase();

  // Detecção simples de cidade
  let detectedCity: string | null = null;
  for (const city of SUPPORTED_CITIES) {
    if (bioLower.includes(city)) {
      // Normaliza o nome da cidade
      detectedCity = normalizeCity(city);
      break;
    }
  }

  // Extrai contextos adicionais
  const context: string[] = [];

  if (bioLower.includes('café') || bioLower.includes('coffee')) {
    context.push('coffee_lover');
  }
  if (bioLower.includes('empreendedor') || bioLower.includes('entrepreneur')) {
    context.push('entrepreneur');
  }
  if (bioLower.includes('mineiro') || bioLower.includes('minas')) {
    context.push('mineiro');
  }

  return { detectedCity, context };
}

/**
 * Normaliza o nome da cidade para exibição
 */
function normalizeCity(city: string): string {
  const cityMap: Record<string, string> = {
    sp: 'São Paulo',
    'são paulo': 'São Paulo',
    rj: 'Rio de Janeiro',
    'rio de janeiro': 'Rio de Janeiro',
    bh: 'Belo Horizonte',
    'belo horizonte': 'Belo Horizonte',
    curitiba: 'Curitiba',
    brasília: 'Brasília',
    salvador: 'Salvador',
    fortaleza: 'Fortaleza',
    campinas: 'Campinas',
    'porto alegre': 'Porto Alegre',
    recife: 'Recife',
    goiânia: 'Goiânia',
  };

  return cityMap[city] || city.charAt(0).toUpperCase() + city.slice(1);
}

/**
 * Gera uma mensagem personalizada usando a OpenAI
 */
export async function generatePersonalizedMessage(
  context: MessageContext
): Promise<string> {
  const interactionText =
    context.interactionType === 'comment'
      ? 'comentou em uma foto'
      : 'curtiu uma foto';

  const cityContext = context.detectedCity
    ? `Cidade Detectada na Bio: ${context.detectedCity}`
    : 'Cidade não identificada na bio';

  const systemPrompt = `Role: Você é o dono do "Café Canastra". Está respondendo manualmente a um seguidor que acabou de ${interactionText} sua.

Contexto:
- Nome Usuário: ${context.username}
- Nome Completo: ${context.fullName || 'Não informado'}
- ${cityContext}
- Tipo de Interação: ${context.interactionType}
- Bio do Usuário: ${context.bio || 'Não disponível'}

Diretrizes:
1. Comece agradecendo a interação de forma sutil. Ex: "Opa ${context.username}, legal ver você por aqui!" ou "Obrigado pelo carinho na foto!".
2. Conexão Geográfica: SE a cidade foi detectada e for atendida, conecte: "Vi que você é de [cidade], mandamos muito café praí!".
3. Oferta (Soft Sell): "Como você acabou de chegar, queria te dar um presente de boas-vindas pra testar nossos grãos."
4. Call to Action: "O cupom é CANASTRA10, usa lá no site :)"
5. Restrição: Máximo de 280 caracteres. Tom informal, mineiro, acolhedor. Sem hashtags.
6. IMPORTANTE: Retorne APENAS a mensagem, sem explicações ou comentários adicionais.`;

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: systemPrompt,
        },
        {
          role: 'user',
          content: `Gere uma mensagem de DM personalizada para @${context.username}`,
        },
      ],
      max_tokens: 150,
      temperature: 0.8,
    });

    const message = response.choices[0]?.message?.content?.trim();

    if (!message) {
      throw new Error('Resposta vazia da OpenAI');
    }

    // Garante limite de caracteres
    if (message.length > 280) {
      logger.warn('Mensagem truncada', {
        original: message.length,
        truncated: 280,
      });
      return message.substring(0, 277) + '...';
    }

    logger.debug('Mensagem gerada', {
      username: context.username,
      length: message.length,
    });

    return message;
  } catch (error) {
    logger.error('Erro ao gerar mensagem', { error: String(error) });

    // Fallback para mensagem genérica
    return generateFallbackMessage(context);
  }
}

/**
 * Gera mensagem de fallback caso a IA falhe
 */
function generateFallbackMessage(context: MessageContext): string {
  const greeting = `Opa ${context.username}! `;
  const thanks = 'Obrigado pelo carinho na foto! ';
  const offer =
    'Como presente de boas-vindas, usa o cupom CANASTRA10 no site pra testar nossos grãos. ';
  const closing = 'Qualquer dúvida, só chamar :)';

  return greeting + thanks + offer + closing;
}

// Execução direta para teste
if (require.main === module) {
  (async () => {
    const testContext: MessageContext = {
      username: 'teste_usuario',
      fullName: 'João Silva',
      bio: 'Amante de café | SP',
      detectedCity: 'São Paulo',
      interactionType: 'like',
    };

    const message = await generatePersonalizedMessage(testContext);
    console.log('Mensagem gerada:');
    console.log(message);
    console.log(`\nCaracteres: ${message.length}`);
  })();
}
