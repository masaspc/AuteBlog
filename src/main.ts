#!/usr/bin/env node
// ===========================================
// WordPress自動ブログ投稿システム - メインエントリーポイント
// ===========================================

import { Command } from 'commander';
import { config as dotenvConfig } from 'dotenv';

// 環境変数を最初に読み込み
dotenvConfig();

import { testApiConnection } from './generator';
import { testWordPressConnection } from './publisher';
import { testNotifications } from './notifier';
import { processOneArticle, runDailyProcess, startScheduler, stopScheduler, getNextScheduledTime } from './scheduler';
import { importKeywordsFromCsv, importKeywordsFromJson, addSingleKeyword, formatKeywordList, formatKeywordStats, exportKeywordsToCsv } from './keywords';
import { getKeywordStats, getTotalStats, getPostRecords, closeDatabase } from './database';
import { logInfo, logError } from './logger';
import type { Priority } from './types';

const program = new Command();

program
  .name('wp-auto-blogger')
  .description('WordPress自動ブログ投稿システム - Claude APIを活用した高品質記事自動生成')
  .version('1.0.0');

// ===========================================
// 接続テストコマンド
// ===========================================
program
  .command('test')
  .description('API接続テストを実行')
  .option('-c, --claude', 'Claude APIのみテスト')
  .option('-w, --wordpress', 'WordPress APIのみテスト')
  .option('-n, --notification', '通知機能のみテスト')
  .action(async (options) => {
    console.log('=== 接続テスト ===\n');

    const testAll = !options.claude && !options.wordpress && !options.notification;

    if (testAll || options.claude) {
      console.log('Claude API接続テスト...');
      const claudeResult = await testApiConnection();
      console.log(claudeResult ? '  ✅ 成功' : '  ❌ 失敗');
    }

    if (testAll || options.wordpress) {
      console.log('\nWordPress API接続テスト...');
      const wpResult = await testWordPressConnection();
      console.log(wpResult ? '  ✅ 成功' : '  ❌ 失敗');
    }

    if (testAll || options.notification) {
      console.log('\n通知機能テスト...');
      const notifyResult = await testNotifications();
      console.log(`  Slack: ${notifyResult.slack ? '✅ 成功' : '⚠️ 未設定または失敗'}`);
      console.log(`  Discord: ${notifyResult.discord ? '✅ 成功' : '⚠️ 未設定または失敗'}`);
    }

    console.log('\n=== テスト完了 ===');
    closeDatabase();
  });

// ===========================================
// キーワード管理コマンド
// ===========================================
const keywordsCmd = program.command('keywords').description('キーワード管理');

keywordsCmd
  .command('add <keyword>')
  .description('キーワードを追加')
  .option('-c, --category <category>', 'カテゴリ')
  .option('-p, --priority <priority>', '優先度 (high/medium/low)', 'medium')
  .option('-t, --template <template>', 'プロンプトテンプレート')
  .action((keyword, options) => {
    const result = addSingleKeyword(keyword, {
      category: options.category,
      priority: options.priority as Priority,
      promptTemplate: options.template,
    });

    if (result) {
      console.log(`✅ キーワード「${keyword}」を追加しました`);
    } else {
      console.log(`⚠️ キーワード「${keyword}」は既に存在します`);
    }

    closeDatabase();
  });

keywordsCmd
  .command('import <file>')
  .description('CSV/JSONファイルからキーワードをインポート')
  .action(async (file) => {
    try {
      let result;
      if (file.endsWith('.csv')) {
        result = await importKeywordsFromCsv(file);
      } else if (file.endsWith('.json')) {
        result = await importKeywordsFromJson(file);
      } else {
        console.error('❌ サポートされていないファイル形式です（.csv または .json のみ）');
        process.exit(1);
      }

      console.log(`✅ インポート完了: 追加 ${result.added}件, スキップ ${result.skipped}件`);
    } catch (error) {
      console.error(`❌ インポートエラー: ${(error as Error).message}`);
      process.exit(1);
    }

    closeDatabase();
  });

keywordsCmd
  .command('list')
  .description('キーワード一覧を表示')
  .option('-s, --status <status>', 'ステータスでフィルター (unused/used/failed)')
  .option('-c, --category <category>', 'カテゴリでフィルター')
  .option('-l, --limit <number>', '表示件数', '20')
  .action((options) => {
    const list = formatKeywordList({
      status: options.status,
      category: options.category,
      limit: parseInt(options.limit, 10),
    });

    console.log(list);
    closeDatabase();
  });

keywordsCmd
  .command('stats')
  .description('キーワード統計を表示')
  .action(() => {
    console.log(formatKeywordStats());
    closeDatabase();
  });

keywordsCmd
  .command('export <file>')
  .description('キーワードをCSVにエクスポート')
  .option('-s, --status <status>', 'ステータスでフィルター')
  .action((file, options) => {
    exportKeywordsToCsv(file, options.status);
    console.log(`✅ エクスポート完了: ${file}`);
    closeDatabase();
  });

// ===========================================
// 記事生成・投稿コマンド
// ===========================================
program
  .command('generate')
  .description('記事を1件生成して投稿')
  .action(async () => {
    console.log('=== 記事生成・投稿 ===\n');

    const result = await processOneArticle();

    if (result.success) {
      console.log(`\n✅ 投稿完了`);
      console.log(`   キーワード: ${result.keyword}`);
      console.log(`   投稿ID: ${result.postId}`);
    } else {
      console.log(`\n❌ 投稿失敗`);
      console.log(`   キーワード: ${result.keyword || '取得失敗'}`);
      console.log(`   エラー: ${result.error}`);
    }

    closeDatabase();
  });

program
  .command('run')
  .description('日次処理を実行（設定された投稿数を処理）')
  .action(async () => {
    console.log('=== 日次処理開始 ===\n');

    await runDailyProcess();

    console.log('\n=== 日次処理完了 ===');
    closeDatabase();
  });

// ===========================================
// スケジューラーコマンド
// ===========================================
program
  .command('schedule')
  .description('スケジューラーを起動（バックグラウンド実行）')
  .action(() => {
    console.log('=== スケジューラー起動 ===\n');

    startScheduler();

    const nextTime = getNextScheduledTime();
    if (nextTime) {
      console.log(`次回実行予定: ${nextTime.toLocaleString('ja-JP')}`);
    }

    console.log('\nCtrl+C で終了\n');

    // 終了シグナルをハンドル
    process.on('SIGINT', () => {
      console.log('\n\n=== スケジューラー停止 ===');
      stopScheduler();
      closeDatabase();
      process.exit(0);
    });

    process.on('SIGTERM', () => {
      stopScheduler();
      closeDatabase();
      process.exit(0);
    });
  });

// ===========================================
// 統計コマンド
// ===========================================
program
  .command('stats')
  .description('統計情報を表示')
  .action(() => {
    console.log('=== 統計情報 ===\n');

    const keywordStats = getKeywordStats();
    console.log('【キーワード】');
    console.log(`  総数: ${keywordStats.total}`);
    console.log(`  未使用: ${keywordStats.unused}`);
    console.log(`  使用済み: ${keywordStats.used}`);
    console.log(`  失敗: ${keywordStats.failed}`);

    const totalStats = getTotalStats();
    console.log('\n【投稿】');
    console.log(`  総投稿数: ${totalStats.totalPosts}`);
    console.log(`  総トークン: ${totalStats.totalTokens.toLocaleString()}`);
    console.log(`  推定コスト: $${totalStats.totalCost.toFixed(4)}`);
    console.log(`  平均トークン/投稿: ${totalStats.averageTokensPerPost.toLocaleString()}`);

    closeDatabase();
  });

// ===========================================
// 投稿履歴コマンド
// ===========================================
program
  .command('history')
  .description('投稿履歴を表示')
  .option('-l, --limit <number>', '表示件数', '10')
  .action((options) => {
    const records = getPostRecords({ limit: parseInt(options.limit, 10) });

    console.log('=== 投稿履歴 ===\n');

    if (records.length === 0) {
      console.log('投稿履歴がありません');
    } else {
      for (const record of records) {
        const status = record.wpPostId ? '✅' : '❌';
        console.log(`${status} [${record.createdAt}] ${record.title}`);
        console.log(`   キーワード: ${record.keyword} | カテゴリ: ${record.category}`);
        if (record.wpPostId) {
          console.log(`   投稿ID: ${record.wpPostId} | 文字数: ${record.characterCount}`);
        }
        if (record.errorMessage) {
          console.log(`   エラー: ${record.errorMessage}`);
        }
        console.log('');
      }
    }

    closeDatabase();
  });

// ===========================================
// メイン処理
// ===========================================
async function main() {
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    logError('実行エラー', error as Error);
    console.error(`エラー: ${(error as Error).message}`);
    closeDatabase();
    process.exit(1);
  }
}

// コマンドが指定されなかった場合はヘルプを表示
if (process.argv.length <= 2) {
  program.outputHelp();
  process.exit(0);
}

main();
