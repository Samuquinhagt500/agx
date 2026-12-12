'use strict';

/** Agenda um backup diário no horário local (formato HH:MM). */
function startDailyBackupScheduler({ time, log, run }) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(time || '').trim());
  if (!match) {
    log.warn('BACKUP_TIME inválido; backup automático desativado', { value: time });
    return { stop() {}, nextRun: null };
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  let timer = null;
  let stopped = false;

  function nextOccurrence(from = new Date()) {
    const next = new Date(from);
    next.setHours(hour, minute, 0, 0);
    if (next <= from) next.setDate(next.getDate() + 1);
    return next;
  }

  function scheduleNext() {
    if (stopped) return;
    const next = nextOccurrence();
    const delay = Math.max(1000, next.getTime() - Date.now());
    log.info('Próximo backup automático agendado', { at: next.toISOString(), inMinutes: Math.round(delay / 60000) });
    timer = setTimeout(async () => {
      try {
        await run();
      } catch (error) {
        // createBackup já registra a falha; garantimos que o agendador continue.
        log.error('Backup automático falhou', error.message);
      } finally {
        scheduleNext();
      }
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
  }

  scheduleNext();

  return {
    get nextRun() {
      return stopped ? null : nextOccurrence().toISOString();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    }
  };
}

module.exports = { startDailyBackupScheduler };
