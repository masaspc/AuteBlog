// ===========================================
// キーワード管理モジュール
// ===========================================

import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import type { KeywordInput, Priority } from './types';
import { addKeyword, addKeywords, getKeywords, getKeywordStats } from './database';
import { inferCategory } from './config';
import { logInfo, logError } from './logger';

const DATA_DIR = path.join(__dirname, '..', 'data');

// CSVファイルからキーワードをインポート
export async function importKeywordsFromCsv(filePath: string): Promise<{ added: number; skipped: number }> {
  const absolutePath = path.isAbsolute(filePath) ? filePath : path.join(DATA_DIR, filePath);

  if (!fs.existsSync(absolutePath)) {
    throw new Error(`ファイルが見つかりません: ${absolutePath}`);
  }

  const content = fs.readFileSync(absolutePath, 'utf-8');
  const records = parse(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  }) as Record<string, string>[];

  const keywords: KeywordInput[] = records.map(record => ({
    keyword: record.keyword || record['キーワード'],
    category: record.category || record['カテゴリ'] || inferCategory(record.keyword || record['キーワード']),
    priority: (record.priority || record['優先度'] || 'medium') as Priority,
    promptTemplate: record.prompt_template || record['テンプレート'],
  }));

  const result = addKeywords(keywords);
  logInfo('CSVからキーワードをインポートしました', { file: absolutePath, ...result });
  return result;
}

// JSONファイルからキーワードをインポート
export async function importKeywordsFromJson(filePath: string): Promise<{ added: number; skipped: number }> {
  const absolutePath = path.isAbsolute(filePath) ? filePath : path.join(DATA_DIR, filePath);

  if (!fs.existsSync(absolutePath)) {
    throw new Error(`ファイルが見つかりません: ${absolutePath}`);
  }

  const content = fs.readFileSync(absolutePath, 'utf-8');
  const data = JSON.parse(content);

  let keywords: KeywordInput[];

  // 配列形式またはオブジェクト形式をサポート
  if (Array.isArray(data)) {
    keywords = data.map((item: string | Record<string, unknown>) => {
      if (typeof item === 'string') {
        return {
          keyword: item,
          category: inferCategory(item),
        };
      }
      return {
        keyword: item.keyword as string,
        category: (item.category as string) || inferCategory(item.keyword as string),
        priority: item.priority as Priority,
        promptTemplate: item.promptTemplate as string,
        customParams: item.customParams as Record<string, string>,
      };
    });
  } else if (data.keywords) {
    keywords = data.keywords.map((item: string | Record<string, unknown>) => {
      if (typeof item === 'string') {
        return {
          keyword: item,
          category: inferCategory(item),
        };
      }
      return {
        keyword: item.keyword as string,
        category: (item.category as string) || inferCategory(item.keyword as string),
        priority: item.priority as Priority,
        promptTemplate: item.promptTemplate as string,
        customParams: item.customParams as Record<string, string>,
      };
    });
  } else {
    throw new Error('JSONファイルの形式が不正です');
  }

  const result = addKeywords(keywords);
  logInfo('JSONからキーワードをインポートしました', { file: absolutePath, ...result });
  return result;
}

// キーワードを単体追加
export function addSingleKeyword(
  keyword: string,
  options: {
    category?: string;
    priority?: Priority;
    promptTemplate?: string;
  } = {}
): boolean {
  const input: KeywordInput = {
    keyword,
    category: options.category || inferCategory(keyword),
    priority: options.priority,
    promptTemplate: options.promptTemplate,
  };

  const result = addKeyword(input);
  return result !== null;
}

// キーワードをCSVにエクスポート
export function exportKeywordsToCsv(filePath: string, status?: string): void {
  const keywords = getKeywords({ status: status as 'unused' | 'used' | 'failed' | undefined });

  const records = keywords.map(kw => ({
    id: kw.id,
    keyword: kw.keyword,
    category: kw.category,
    priority: kw.priority,
    status: kw.status,
    created_at: kw.createdAt,
    used_at: kw.usedAt || '',
  }));

  const csv = stringify(records, {
    header: true,
    columns: ['id', 'keyword', 'category', 'priority', 'status', 'created_at', 'used_at'],
  });

  const absolutePath = path.isAbsolute(filePath) ? filePath : path.join(DATA_DIR, filePath);
  fs.writeFileSync(absolutePath, csv, 'utf-8');
  logInfo('キーワードをCSVにエクスポートしました', { file: absolutePath, count: records.length });
}

// キーワード一覧を表示用にフォーマット
export function formatKeywordList(options: {
  status?: 'unused' | 'used' | 'failed';
  category?: string;
  limit?: number;
} = {}): string {
  const keywords = getKeywords(options);

  if (keywords.length === 0) {
    return '該当するキーワードがありません';
  }

  const lines = keywords.map(kw => {
    const priorityMark = kw.priority === 'high' ? '★' : kw.priority === 'medium' ? '●' : '○';
    const statusMark = kw.status === 'unused' ? '[ ]' : kw.status === 'used' ? '[✓]' : '[✗]';
    return `${statusMark} ${priorityMark} [${kw.category}] ${kw.keyword}`;
  });

  return lines.join('\n');
}

// キーワード統計を表示用にフォーマット
export function formatKeywordStats(): string {
  const stats = getKeywordStats();

  const lines = [
    '=== キーワード統計 ===',
    `総数: ${stats.total}`,
    `未使用: ${stats.unused}`,
    `使用済み: ${stats.used}`,
    `失敗: ${stats.failed}`,
    '',
    '--- カテゴリ別 ---',
    ...Object.entries(stats.byCategory).map(([cat, count]) => `  ${cat}: ${count}`),
    '',
    '--- 優先度別 ---',
    ...Object.entries(stats.byPriority).map(([pri, count]) => `  ${pri}: ${count}`),
  ];

  return lines.join('\n');
}
