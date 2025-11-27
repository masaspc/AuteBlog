// ===========================================
// データベース管理（SQLite）
// ===========================================

import Database from 'better-sqlite3';
import * as path from 'path';
import * as fs from 'fs';
import type {
  Keyword,
  KeywordInput,
  PostRecord,
  Priority,
  KeywordStatus,
  ApiStats
} from './types';
import { logInfo, logError } from './logger';

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'posts.db');

// データディレクトリを作成
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// データベース接続
const db = new Database(DB_PATH);

// テーブル作成
function initializeDatabase(): void {
  // キーワードテーブル
  db.exec(`
    CREATE TABLE IF NOT EXISTS keywords (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL DEFAULT 'general',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'unused',
      prompt_template TEXT,
      custom_params TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      used_at TEXT
    )
  `);

  // 投稿履歴テーブル
  db.exec(`
    CREATE TABLE IF NOT EXISTS posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword_id INTEGER NOT NULL,
      keyword TEXT NOT NULL,
      wp_post_id INTEGER,
      title TEXT NOT NULL,
      slug TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      category TEXT NOT NULL,
      tags TEXT,
      character_count INTEGER NOT NULL DEFAULT 0,
      tokens_used INTEGER NOT NULL DEFAULT 0,
      featured_image_id INTEGER,
      published_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      error_message TEXT,
      FOREIGN KEY (keyword_id) REFERENCES keywords(id)
    )
  `);

  // API使用量テーブル
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL UNIQUE,
      total_calls INTEGER NOT NULL DEFAULT 0,
      total_tokens_input INTEGER NOT NULL DEFAULT 0,
      total_tokens_output INTEGER NOT NULL DEFAULT 0,
      estimated_cost REAL NOT NULL DEFAULT 0
    )
  `);

  // インデックス作成
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_keywords_status ON keywords(status);
    CREATE INDEX IF NOT EXISTS idx_keywords_priority ON keywords(priority);
    CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at);
    CREATE INDEX IF NOT EXISTS idx_api_stats_date ON api_stats(date);
  `);

  logInfo('データベースを初期化しました');
}

// 初期化を実行
initializeDatabase();

// ===========================================
// キーワード管理
// ===========================================

// キーワードを追加
export function addKeyword(input: KeywordInput): Keyword | null {
  try {
    const stmt = db.prepare(`
      INSERT INTO keywords (keyword, category, priority, prompt_template, custom_params)
      VALUES (?, ?, ?, ?, ?)
    `);

    const result = stmt.run(
      input.keyword,
      input.category,
      input.priority || 'medium',
      input.promptTemplate || null,
      input.customParams ? JSON.stringify(input.customParams) : null
    );

    logInfo('キーワードを追加しました', { keyword: input.keyword });
    return getKeywordById(result.lastInsertRowid as number);
  } catch (error) {
    if ((error as Error).message.includes('UNIQUE constraint failed')) {
      logWarn('キーワードは既に存在します', { keyword: input.keyword });
      return null;
    }
    throw error;
  }
}

// キーワードを一括追加
export function addKeywords(inputs: KeywordInput[]): { added: number; skipped: number } {
  let added = 0;
  let skipped = 0;

  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO keywords (keyword, category, priority, prompt_template, custom_params)
    VALUES (?, ?, ?, ?, ?)
  `);

  const transaction = db.transaction((items: KeywordInput[]) => {
    for (const input of items) {
      const result = insertStmt.run(
        input.keyword,
        input.category,
        input.priority || 'medium',
        input.promptTemplate || null,
        input.customParams ? JSON.stringify(input.customParams) : null
      );
      if (result.changes > 0) {
        added++;
      } else {
        skipped++;
      }
    }
  });

  transaction(inputs);
  logInfo('キーワードを一括追加しました', { added, skipped });
  return { added, skipped };
}

// IDでキーワードを取得
export function getKeywordById(id: number): Keyword | null {
  const row = db.prepare('SELECT * FROM keywords WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapRowToKeyword(row) : null;
}

// 未使用キーワードを優先度順に取得
export function getNextKeyword(): Keyword | null {
  const row = db.prepare(`
    SELECT * FROM keywords
    WHERE status = 'unused'
    ORDER BY
      CASE priority
        WHEN 'high' THEN 1
        WHEN 'medium' THEN 2
        WHEN 'low' THEN 3
      END,
      created_at ASC
    LIMIT 1
  `).get() as Record<string, unknown> | undefined;

  return row ? mapRowToKeyword(row) : null;
}

// キーワードのステータスを更新
export function updateKeywordStatus(id: number, status: KeywordStatus): void {
  const stmt = db.prepare(`
    UPDATE keywords
    SET status = ?, used_at = CASE WHEN ? = 'used' THEN datetime('now') ELSE used_at END
    WHERE id = ?
  `);
  stmt.run(status, status, id);
  logInfo('キーワードステータスを更新しました', { id, status });
}

// キーワード一覧を取得
export function getKeywords(options: {
  status?: KeywordStatus;
  category?: string;
  limit?: number;
  offset?: number;
} = {}): Keyword[] {
  let query = 'SELECT * FROM keywords WHERE 1=1';
  const params: unknown[] = [];

  if (options.status) {
    query += ' AND status = ?';
    params.push(options.status);
  }
  if (options.category) {
    query += ' AND category = ?';
    params.push(options.category);
  }

  query += ' ORDER BY created_at DESC';

  if (options.limit) {
    query += ' LIMIT ?';
    params.push(options.limit);
    if (options.offset) {
      query += ' OFFSET ?';
      params.push(options.offset);
    }
  }

  const rows = db.prepare(query).all(...params) as Record<string, unknown>[];
  return rows.map(mapRowToKeyword);
}

// キーワード統計を取得
export function getKeywordStats(): {
  total: number;
  unused: number;
  used: number;
  failed: number;
  byCategory: Record<string, number>;
  byPriority: Record<string, number>;
} {
  const total = (db.prepare('SELECT COUNT(*) as count FROM keywords').get() as { count: number }).count;
  const unused = (db.prepare("SELECT COUNT(*) as count FROM keywords WHERE status = 'unused'").get() as { count: number }).count;
  const used = (db.prepare("SELECT COUNT(*) as count FROM keywords WHERE status = 'used'").get() as { count: number }).count;
  const failed = (db.prepare("SELECT COUNT(*) as count FROM keywords WHERE status = 'failed'").get() as { count: number }).count;

  const categoryRows = db.prepare('SELECT category, COUNT(*) as count FROM keywords GROUP BY category').all() as { category: string; count: number }[];
  const byCategory: Record<string, number> = {};
  for (const row of categoryRows) {
    byCategory[row.category] = row.count;
  }

  const priorityRows = db.prepare('SELECT priority, COUNT(*) as count FROM keywords GROUP BY priority').all() as { priority: string; count: number }[];
  const byPriority: Record<string, number> = {};
  for (const row of priorityRows) {
    byPriority[row.priority] = row.count;
  }

  return { total, unused, used, failed, byCategory, byPriority };
}

// ===========================================
// 投稿履歴管理
// ===========================================

// 投稿履歴を追加
export function addPostRecord(record: Omit<PostRecord, 'id' | 'createdAt'>): PostRecord {
  const stmt = db.prepare(`
    INSERT INTO posts (
      keyword_id, keyword, wp_post_id, title, slug, status,
      category, tags, character_count, tokens_used,
      featured_image_id, published_at, error_message
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    record.keywordId,
    record.keyword,
    record.wpPostId || null,
    record.title,
    record.slug,
    record.status,
    record.category,
    record.tags,
    record.characterCount,
    record.tokensUsed,
    record.featuredImageId || null,
    record.publishedAt || null,
    record.errorMessage || null
  );

  logInfo('投稿履歴を追加しました', { id: result.lastInsertRowid, keyword: record.keyword });
  return getPostRecordById(result.lastInsertRowid as number)!;
}

// IDで投稿履歴を取得
export function getPostRecordById(id: number): PostRecord | null {
  const row = db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapRowToPostRecord(row) : null;
}

// 投稿履歴一覧を取得
export function getPostRecords(options: {
  limit?: number;
  offset?: number;
  status?: string;
} = {}): PostRecord[] {
  let query = 'SELECT * FROM posts WHERE 1=1';
  const params: unknown[] = [];

  if (options.status) {
    query += ' AND status = ?';
    params.push(options.status);
  }

  query += ' ORDER BY created_at DESC';

  if (options.limit) {
    query += ' LIMIT ?';
    params.push(options.limit);
    if (options.offset) {
      query += ' OFFSET ?';
      params.push(options.offset);
    }
  }

  const rows = db.prepare(query).all(...params) as Record<string, unknown>[];
  return rows.map(mapRowToPostRecord);
}

// 今日の投稿数を取得
export function getTodayPostCount(): number {
  const row = db.prepare(`
    SELECT COUNT(*) as count FROM posts
    WHERE date(created_at) = date('now')
    AND wp_post_id IS NOT NULL
  `).get() as { count: number };
  return row.count;
}

// 過去の記事タイトルを取得（重複チェック用）
export function getPastTitles(limit: number = 100): string[] {
  const rows = db.prepare(`
    SELECT title FROM posts
    ORDER BY created_at DESC
    LIMIT ?
  `).all(limit) as { title: string }[];
  return rows.map(row => row.title);
}

// ===========================================
// API統計管理
// ===========================================

// API使用量を記録
export function recordApiUsage(tokensInput: number, tokensOutput: number): void {
  const today = new Date().toISOString().split('T')[0];

  // Sonnet の料金: 入力 $3/MTok, 出力 $15/MTok
  const costInput = (tokensInput / 1_000_000) * 3;
  const costOutput = (tokensOutput / 1_000_000) * 15;
  const cost = costInput + costOutput;

  const stmt = db.prepare(`
    INSERT INTO api_stats (date, total_calls, total_tokens_input, total_tokens_output, estimated_cost)
    VALUES (?, 1, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET
      total_calls = total_calls + 1,
      total_tokens_input = total_tokens_input + ?,
      total_tokens_output = total_tokens_output + ?,
      estimated_cost = estimated_cost + ?
  `);

  stmt.run(today, tokensInput, tokensOutput, cost, tokensInput, tokensOutput, cost);
}

// API統計を取得
export function getApiStats(days: number = 30): ApiStats[] {
  const rows = db.prepare(`
    SELECT * FROM api_stats
    WHERE date >= date('now', '-' || ? || ' days')
    ORDER BY date DESC
  `).all(days) as Record<string, unknown>[];

  return rows.map(row => ({
    totalCalls: row.total_calls as number,
    totalTokensInput: row.total_tokens_input as number,
    totalTokensOutput: row.total_tokens_output as number,
    estimatedCost: row.estimated_cost as number,
    date: row.date as string,
  }));
}

// 合計統計を取得
export function getTotalStats(): {
  totalPosts: number;
  totalTokens: number;
  totalCost: number;
  averageTokensPerPost: number;
} {
  const posts = (db.prepare('SELECT COUNT(*) as count FROM posts WHERE wp_post_id IS NOT NULL').get() as { count: number }).count;
  const stats = db.prepare('SELECT SUM(total_tokens_input + total_tokens_output) as tokens, SUM(estimated_cost) as cost FROM api_stats').get() as { tokens: number | null; cost: number | null };

  return {
    totalPosts: posts,
    totalTokens: stats.tokens || 0,
    totalCost: stats.cost || 0,
    averageTokensPerPost: posts > 0 ? Math.round((stats.tokens || 0) / posts) : 0,
  };
}

// ===========================================
// ヘルパー関数
// ===========================================

function mapRowToKeyword(row: Record<string, unknown>): Keyword {
  return {
    id: row.id as number,
    keyword: row.keyword as string,
    category: row.category as string,
    priority: row.priority as Priority,
    status: row.status as KeywordStatus,
    promptTemplate: row.prompt_template as string | undefined,
    customParams: row.custom_params ? JSON.parse(row.custom_params as string) : undefined,
    createdAt: row.created_at as string,
    usedAt: row.used_at as string | undefined,
  };
}

function mapRowToPostRecord(row: Record<string, unknown>): PostRecord {
  return {
    id: row.id as number,
    keywordId: row.keyword_id as number,
    keyword: row.keyword as string,
    wpPostId: row.wp_post_id as number | undefined,
    title: row.title as string,
    slug: row.slug as string,
    status: row.status as PostRecord['status'],
    category: row.category as string,
    tags: row.tags as string,
    characterCount: row.character_count as number,
    tokensUsed: row.tokens_used as number,
    featuredImageId: row.featured_image_id as number | undefined,
    publishedAt: row.published_at as string | undefined,
    createdAt: row.created_at as string,
    errorMessage: row.error_message as string | undefined,
  };
}

function logWarn(message: string, metadata?: Record<string, unknown>): void {
  console.warn(message, metadata);
}

// データベースを閉じる
export function closeDatabase(): void {
  db.close();
  logInfo('データベースを閉じました');
}
