import { addMinutes, setHours, getHours, isAfter, addDays } from 'date-fns';

/**
 * Calcula o momento ideal para enviar a DM "sniper"
 * - Delay aleatório entre 45min e 48h
 * - Evita horários noturnos (23h-08h)
 * - Adiciona jitter para parecer humano
 */
export function calculateSniperTime(): Date {
  const now = new Date();

  // 1. Gera delay base: Mínimo 45 min, Máximo 48 horas (2880 min)
  const randomDelayMinutes = Math.floor(Math.random() * (2880 - 45 + 1) + 45);
  let targetTime = addMinutes(now, randomDelayMinutes);

  // 2. Humanização Noturna (Evitar envios entre 23h e 08h)
  const hour = getHours(targetTime);

  if (hour >= 23 || hour < 8) {
    // Se caiu na madrugada, empurra para a manhã seguinte (09:00 + jitter de 60min)
    const morningJitter = Math.floor(Math.random() * 60);
    targetTime = setHours(targetTime, 9);
    targetTime = addMinutes(targetTime, morningJitter);

    // Se ao ajustar para manhã ficou no passado (virada de dia), adiciona 24h
    if (!isAfter(targetTime, now)) {
      targetTime = addDays(targetTime, 1);
    }
  }

  return targetTime;
}

/**
 * Delay aleatório entre ações para simular comportamento humano
 * @param minMs Mínimo em milissegundos
 * @param maxMs Máximo em milissegundos
 */
export function randomDelay(minMs: number, maxMs: number): Promise<void> {
  const delay = Math.floor(Math.random() * (maxMs - minMs + 1) + minMs);
  return new Promise((resolve) => setTimeout(resolve, delay));
}

/**
 * Delay entre requisições à API do Instagram
 * Varia de 2 a 5 segundos para evitar rate limiting
 */
export function apiDelay(): Promise<void> {
  return randomDelay(2000, 5000);
}

/**
 * Delay entre envio de DMs
 * Varia de 30 segundos a 2 minutos
 */
export function dmDelay(): Promise<void> {
  return randomDelay(30000, 120000);
}

/**
 * Calcula se estamos dentro da janela de operação permitida
 * Só opera entre 08:00 e 22:00
 */
export function isWithinOperatingHours(): boolean {
  const hour = getHours(new Date());
  return hour >= 8 && hour < 22;
}

/**
 * Calcula quantas DMs já enviamos hoje
 * Usado para respeitar o limite diário
 */
export function minutesUntilNextWindow(): number {
  const now = new Date();
  const hour = getHours(now);

  if (hour >= 22) {
    // Próxima janela é às 8h do dia seguinte
    return (24 - hour + 8) * 60;
  } else if (hour < 8) {
    // Próxima janela é às 8h de hoje
    return (8 - hour) * 60;
  }

  return 0; // Já estamos na janela
}
