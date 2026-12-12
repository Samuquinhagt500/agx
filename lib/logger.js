'use strict';

/**
 * Logger simples com data/hora ISO. Sem dependências.
 * Formato: 2026-12-11T03:30:00.000Z INFO  [AGX] mensagem {"extra":...}
 */
function createLogger(scope = 'AGX', sink = console) {
  function write(level, message, extra) {
    const stamp = new Date().toISOString();
    let line = `${stamp} ${level.padEnd(5)} [${scope}] ${message}`;
    if (extra !== undefined) {
      try {
        line += ` ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`;
      } catch (_) {
        line += ' [extra não serializável]';
      }
    }
    if (level === 'ERROR') sink.error(line);
    else if (level === 'WARN') sink.warn(line);
    else sink.log(line);
  }

  return {
    info: (message, extra) => write('INFO', message, extra),
    warn: (message, extra) => write('WARN', message, extra),
    error: (message, extra) => write('ERROR', message, extra),
    debug: (message, extra) => write('DEBUG', message, extra)
  };
}

module.exports = { createLogger };
