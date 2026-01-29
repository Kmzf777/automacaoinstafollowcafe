import {
  IgApiClient,
  IgCheckpointError,
  IgLoginTwoFactorRequiredError,
  IgLoginBadPasswordError,
  IgLoginInvalidUserError,
} from 'instagram-private-api';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { createInterface } from 'readline';
import { env } from '../config/env';
import { createLogger } from '../utils/logger';

const logger = createLogger('ig-session');
const STATE_FILE = './state.json';

export const ig = new IgApiClient();

/**
 * Prompt interativo para capturar input do terminal
 */
function prompt(question: string): Promise<string> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/**
 * Salva o estado da sessão para persistência
 */
async function saveSession(): Promise<void> {
  const serialized = await ig.state.serialize();
  delete serialized.constants;
  writeFileSync(STATE_FILE, JSON.stringify(serialized, null, 2));
  logger.info('Sessão salva em state.json');
}

/**
 * Carrega sessão existente do arquivo
 */
async function loadSession(): Promise<boolean> {
  if (!existsSync(STATE_FILE)) {
    logger.info('Nenhuma sessão existente encontrada');
    return false;
  }

  try {
    const data = readFileSync(STATE_FILE, 'utf-8');
    const state = JSON.parse(data);
    await ig.state.deserialize(state);
    logger.info('Sessão carregada do state.json');
    return true;
  } catch (error) {
    logger.warn('Falha ao carregar sessão', { error: String(error) });
    return false;
  }
}

/**
 * Configura proxy se definido
 */
function setupProxy(): void {
  if (env.IG_PROXY) {
    ig.state.proxyUrl = env.IG_PROXY;
    logger.info('Proxy configurado', { proxy: env.IG_PROXY.replace(/:[^:@]+@/, ':***@') });
  }
}

/**
 * Handler para checkpoint (verificação por email/SMS)
 */
async function handleCheckpoint(): Promise<void> {
  logger.warn('Checkpoint detectado - verificação necessária');

  await ig.challenge.auto(true);
  logger.info('Código de verificação enviado');

  const code = await prompt('Digite o código de verificação recebido: ');
  await ig.challenge.sendSecurityCode(code);

  logger.info('Código verificado com sucesso');
  await saveSession();
}

/**
 * Handler para 2FA (autenticação de dois fatores)
 */
async function handle2FA(
  twoFactorIdentifier: string,
  verificationMethod: string
): Promise<void> {
  logger.warn('2FA detectado', { method: verificationMethod });

  const code = await prompt(`Digite o código 2FA (${verificationMethod}): `);

  await ig.account.twoFactorLogin({
    username: env.IG_USERNAME,
    twoFactorIdentifier,
    verificationCode: code,
    verificationMethod: '1',
    trustThisDevice: '1',
  });

  logger.info('2FA verificado com sucesso');
  await saveSession();
}

/**
 * Realiza login com tratamento completo de challenges
 */
async function performLogin(): Promise<void> {
  logger.info('Iniciando login', { username: env.IG_USERNAME });

  ig.state.generateDevice(env.IG_USERNAME);

  try {
    await ig.account.login(env.IG_USERNAME, env.IG_PASSWORD);
    logger.info('Login realizado com sucesso');
    await saveSession();
  } catch (error) {
    if (error instanceof IgCheckpointError) {
      await handleCheckpoint();
    } else if (error instanceof IgLoginTwoFactorRequiredError) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const body = error.response.body as any;
      const twoFactorIdentifier = body.two_factor_identifier || '';
      const isTOTP = body.two_factor_info?.totp_two_factor_on;
      await handle2FA(twoFactorIdentifier, isTOTP ? 'TOTP App' : 'SMS');
    } else if (error instanceof IgLoginBadPasswordError) {
      logger.error('Senha incorreta');
      throw error;
    } else if (error instanceof IgLoginInvalidUserError) {
      logger.error('Usuário inválido');
      throw error;
    } else {
      logger.error('Erro desconhecido no login', { error: String(error) });
      throw error;
    }
  }
}

/**
 * Verifica se a sessão atual ainda é válida
 */
async function validateSession(): Promise<boolean> {
  try {
    await ig.account.currentUser();
    logger.debug('Sessão validada');
    return true;
  } catch {
    logger.warn('Sessão inválida ou expirada');
    return false;
  }
}

/**
 * Inicializa a sessão do Instagram
 * - Tenta carregar sessão existente
 * - Se inválida ou inexistente, faz login
 * - Trata todos os tipos de challenge
 */
export async function initializeSession(): Promise<IgApiClient> {
  setupProxy();

  const sessionLoaded = await loadSession();

  if (sessionLoaded) {
    const isValid = await validateSession();
    if (isValid) {
      return ig;
    }
    logger.info('Sessão expirada, realizando novo login');
  }

  await performLogin();
  return ig;
}

/**
 * Wrapper para executar ações com retry automático em caso de sessão expirada
 */
export async function withSession<T>(
  action: (client: IgApiClient) => Promise<T>
): Promise<T> {
  try {
    return await action(ig);
  } catch (error) {
    if (error instanceof IgCheckpointError) {
      await handleCheckpoint();
      return await action(ig);
    }
    throw error;
  }
}

// Execução direta para teste de sessão
if (require.main === module) {
  (async () => {
    try {
      await initializeSession();
      const user = await ig.account.currentUser();
      logger.info('Logado como', { username: user.username, pk: user.pk });
    } catch (error) {
      logger.error('Falha na inicialização', { error: String(error) });
      process.exit(1);
    }
  })();
}
