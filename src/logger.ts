// ===========================================
// ロガー
// ===========================================

import * as winston from 'winston';
import * as path from 'path';
import * as fs from 'fs';

const LOG_DIR = path.join(__dirname, '..', 'logs');

// ログディレクトリを作成
if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

// カスタムフォーマット
const customFormat = winston.format.printf(({ level, message, timestamp, ...metadata }) => {
  let msg = `${timestamp} [${level.toUpperCase()}] ${message}`;
  if (Object.keys(metadata).length > 0) {
    msg += ` ${JSON.stringify(metadata)}`;
  }
  return msg;
});

// ロガーを作成
export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    customFormat
  ),
  transports: [
    // コンソール出力
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        customFormat
      ),
    }),
    // ファイル出力（全ログ）
    new winston.transports.File({
      filename: path.join(LOG_DIR, 'app.log'),
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
    }),
    // ファイル出力（エラーのみ）
    new winston.transports.File({
      filename: path.join(LOG_DIR, 'error.log'),
      level: 'error',
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
    }),
  ],
});

// 便利なログ関数
export function logInfo(message: string, metadata?: Record<string, unknown>): void {
  logger.info(message, metadata);
}

export function logWarn(message: string, metadata?: Record<string, unknown>): void {
  logger.warn(message, metadata);
}

export function logError(message: string, error?: Error, metadata?: Record<string, unknown>): void {
  logger.error(message, { error: error?.message, stack: error?.stack, ...metadata });
}

export function logDebug(message: string, metadata?: Record<string, unknown>): void {
  logger.debug(message, metadata);
}

// 処理時間計測用
export function createTimer(operationName: string): () => void {
  const start = Date.now();
  return () => {
    const duration = Date.now() - start;
    logInfo(`${operationName} 完了`, { durationMs: duration });
  };
}
