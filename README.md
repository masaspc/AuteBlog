# WordPress自動ブログ投稿システム

Claude APIを活用し、キーワードに基づいた高品質なブログ記事を自動生成し、WordPressへ自動投稿するシステムです。

## 機能

- **記事自動生成**: Claude APIによるSEO最適化記事の自動生成
- **WordPress投稿**: REST APIを使用した自動投稿（下書き/公開/予約投稿）
- **キーワード管理**: CSV/JSONからの一括インポート、優先度・カテゴリ管理
- **品質チェック**: 禁止ワードフィルター、文字数・構造チェック、重複検出
- **スケジューリング**: 毎日定時の自動投稿（cron形式）
- **通知機能**: Slack/Discord連携
- **アイキャッチ画像**: Unsplash APIからの自動取得

## セットアップ

### 1. 依存関係のインストール

```bash
npm install
```

### 2. 環境変数の設定

```bash
cp .env.example .env
```

`.env` ファイルを編集して、以下の設定を行います：

```env
# 必須設定
ANTHROPIC_API_KEY=sk-ant-api03-xxxxx
WP_URL=https://your-site.com
WP_USER=admin
WP_APP_PASSWORD=xxxx xxxx xxxx xxxx

# オプション設定
UNSPLASH_ACCESS_KEY=xxxxx
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/xxxxx
POSTS_PER_DAY=1
POST_STATUS=draft
```

### 3. WordPress設定

1. WordPress管理画面 > ユーザー > プロフィール を開く
2. 「アプリケーションパスワード」セクションで新しいパスワードを生成
3. 生成されたパスワードを `WP_APP_PASSWORD` に設定

### 4. 接続テスト

```bash
npm run dev test
```

## 使い方

### キーワード管理

```bash
# キーワードを追加
npm run dev keywords add "Netflix おすすめ 映画" -- -c vod -p high

# CSVからインポート
npm run dev keywords import data/keywords.csv

# JSONからインポート
npm run dev keywords import data/keywords.json

# キーワード一覧表示
npm run dev keywords list

# 統計表示
npm run dev keywords stats
```

### 記事生成・投稿

```bash
# 1記事を生成して投稿
npm run dev generate

# 日次処理（設定された投稿数を処理）
npm run dev run
```

### スケジューラー

```bash
# スケジューラーを起動（バックグラウンド実行）
npm run dev schedule
```

### 統計・履歴

```bash
# 統計情報を表示
npm run dev stats

# 投稿履歴を表示
npm run dev history
```

## ディレクトリ構成

```
wp-auto-blogger/
├── config/
│   ├── settings.json      # 基本設定
│   ├── prompts.json       # プロンプトテンプレート
│   └── categories.json    # カテゴリマッピング
├── data/
│   ├── keywords.csv       # キーワードリスト（サンプル）
│   ├── keywords.json      # キーワードリスト（サンプル）
│   └── posts.db           # 投稿履歴DB（自動生成）
├── src/
│   ├── main.ts            # エントリーポイント
│   ├── generator.ts       # Claude API連携
│   ├── publisher.ts       # WordPress投稿
│   ├── validator.ts       # 品質チェック
│   ├── scheduler.ts       # スケジュール管理
│   ├── notifier.ts        # 通知送信
│   ├── keywords.ts        # キーワード管理
│   ├── database.ts        # DB管理
│   ├── config.ts          # 設定ローダー
│   ├── logger.ts          # ロガー
│   └── types.ts           # 型定義
├── logs/
│   └── app.log            # 実行ログ
├── .env.example           # 環境変数テンプレート
├── package.json
└── tsconfig.json
```

## 設定ファイル

### config/settings.json

基本設定を管理します。

```json
{
  "claude": {
    "model": "claude-sonnet-4-20250514",
    "maxTokens": 8000,
    "temperature": 0.7
  },
  "schedule": {
    "postsPerDay": 1,
    "postTimes": ["08:00", "12:00", "18:00"],
    "timezone": "Asia/Tokyo"
  }
}
```

### config/prompts.json

プロンプトテンプレートを管理します。標準、比較、ハウツー、レビューの4種類のテンプレートが用意されています。

### config/categories.json

カテゴリとWordPressカテゴリIDのマッピングを管理します。

## cron設定例（Linux）

```bash
# 毎日8時、12時、18時に実行
0 8,12,18 * * * cd /path/to/wp-auto-blogger && npm run dev generate >> /var/log/wp-auto-blogger.log 2>&1
```

## 運用上の注意

1. **定期的な目視確認が必要です**（週1回以上推奨）
2. **YMYL（医療・金融・法律）ジャンルには使用しないでください**
3. キーワード選定とプロンプト調整には人的努力が必要です
4. 完全放置での収益化は期待できません

## コスト見積もり

| 項目 | 単価 | 月額（30記事） |
|------|------|----------------|
| Claude API（Sonnet） | 約$0.05/記事 | 約$1.5（約225円） |

## ライセンス

MIT
