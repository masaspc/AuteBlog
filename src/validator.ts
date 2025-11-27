// ===========================================
// 品質チェックモジュール
// ===========================================

import type { GeneratedArticle, ValidationResult } from './types';
import { settings, getForbiddenWords } from './config';
import { getPastTitles } from './database';
import { logInfo, logWarn } from './logger';

// HTMLタグを除去してプレーンテキストを取得
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// H2見出しの数をカウント
function countH2Headings(html: string): number {
  const matches = html.match(/<h2[^>]*>/gi);
  return matches ? matches.length : 0;
}

// H3見出しの数をカウント
function countH3Headings(html: string): number {
  const matches = html.match(/<h3[^>]*>/gi);
  return matches ? matches.length : 0;
}

// 類似度を計算（簡易的なJaccard係数）
function calculateSimilarity(text1: string, text2: string): number {
  const words1 = new Set(text1.toLowerCase().split(/\s+/));
  const words2 = new Set(text2.toLowerCase().split(/\s+/));

  const intersection = new Set([...words1].filter(x => words2.has(x)));
  const union = new Set([...words1, ...words2]);

  return intersection.size / union.size;
}

// 禁止ワードをチェック
function checkForbiddenWords(text: string): string[] {
  const forbiddenWords = getForbiddenWords();
  const foundWords: string[] = [];

  for (const word of forbiddenWords) {
    if (text.includes(word)) {
      foundWords.push(word);
    }
  }

  return foundWords;
}

// 記事を検証
export function validateArticle(article: GeneratedArticle): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const qualitySettings = settings.quality;
  const articleSettings = settings.article;

  logInfo('記事検証を開始します', { title: article.title });

  // 1. タイトルチェック
  if (!article.title || article.title.trim() === '') {
    errors.push('タイトルが空です');
  } else {
    if (article.title.length > articleSettings.titleMaxLength) {
      errors.push(`タイトルが${articleSettings.titleMaxLength}文字を超えています（${article.title.length}文字）`);
    }
    if (!article.title.includes(article.keyword)) {
      warnings.push('タイトルにキーワードが含まれていません');
    }
  }

  // 2. メタディスクリプションチェック
  if (!article.metaDescription || article.metaDescription.trim() === '') {
    errors.push('メタディスクリプションが空です');
  } else {
    const metaLength = article.metaDescription.length;
    if (metaLength > articleSettings.metaDescriptionLength + 20) {
      warnings.push(`メタディスクリプションが長すぎます（${metaLength}文字）`);
    }
    if (metaLength < 50) {
      warnings.push(`メタディスクリプションが短すぎます（${metaLength}文字）`);
    }
  }

  // 3. 本文コンテンツチェック
  if (!article.content || article.content.trim() === '') {
    errors.push('本文が空です');
  } else {
    const plainText = stripHtml(article.content);
    const charCount = plainText.length;

    // 文字数チェック
    if (charCount < articleSettings.minCharacters) {
      errors.push(`文字数が最低要件を満たしていません（${charCount}文字 < ${articleSettings.minCharacters}文字）`);
    }
    if (charCount < articleSettings.targetCharacters.min) {
      warnings.push(`文字数が目標下限を下回っています（${charCount}文字 < ${articleSettings.targetCharacters.min}文字）`);
    }
    if (charCount > articleSettings.targetCharacters.max) {
      warnings.push(`文字数が目標上限を超えています（${charCount}文字 > ${articleSettings.targetCharacters.max}文字）`);
    }

    // 構造チェック
    if (qualitySettings.enableStructureCheck) {
      const h2Count = countH2Headings(article.content);
      const h3Count = countH3Headings(article.content);

      if (h2Count < articleSettings.minH2Headings) {
        errors.push(`H2見出しが少なすぎます（${h2Count}個 < ${articleSettings.minH2Headings}個）`);
      }
      if (h3Count === 0) {
        warnings.push('H3見出しがありません');
      }
    }

    // 禁止ワードチェック
    if (qualitySettings.enableForbiddenWordFilter) {
      const foundForbidden = checkForbiddenWords(plainText);
      if (foundForbidden.length > 0) {
        errors.push(`禁止ワードが含まれています: ${foundForbidden.join(', ')}`);
      }
    }
  }

  // 4. 重複チェック
  if (qualitySettings.enableDuplicateCheck) {
    const pastTitles = getPastTitles(100);

    // タイトル重複チェック
    for (const pastTitle of pastTitles) {
      const similarity = calculateSimilarity(article.title, pastTitle);
      if (similarity >= qualitySettings.similarityThreshold) {
        errors.push(`タイトルが過去の記事と類似しています: "${pastTitle}"`);
        break;
      }
    }
  }

  // 5. タグチェック
  if (!article.tags || article.tags.length === 0) {
    warnings.push('タグが設定されていません');
  } else if (article.tags.length > 10) {
    warnings.push('タグが多すぎます（10個以下を推奨）');
  }

  const isValid = errors.length === 0;

  if (isValid) {
    logInfo('記事検証: 合格', { warnings: warnings.length });
  } else {
    logWarn('記事検証: 不合格', { errors, warnings });
  }

  return { isValid, errors, warnings };
}

// 禁止ワードを除去
export function removeForbiddenWords(text: string): string {
  const forbiddenWords = getForbiddenWords();
  let result = text;

  for (const word of forbiddenWords) {
    // 禁止ワードを適切な代替表現に置換
    const replacements: Record<string, string> = {
      '絶対': '非常に',
      '100%': '高い確率で',
      '必ず': '多くの場合',
      '確実に': '高確率で',
      '完璧': '優れた',
      '最強': '優秀な',
      '究極': '高度な',
      '奇跡': '驚くべき',
      '魔法': '効果的な',
      '誰でも': '多くの人が',
      '今だけ': '期間中は',
      '簡単に稼げる': '収益を得られる可能性がある',
      '保証': '期待できる',
    };

    if (replacements[word]) {
      result = result.replace(new RegExp(word, 'g'), replacements[word]);
    }
  }

  return result;
}

// コンテンツを自動修正
export function autoFixContent(article: GeneratedArticle): GeneratedArticle {
  logInfo('コンテンツの自動修正を実行します');

  let fixedContent = article.content;
  let fixedTitle = article.title;
  let fixedMetaDescription = article.metaDescription;

  // 禁止ワードを除去
  fixedContent = removeForbiddenWords(fixedContent);
  fixedTitle = removeForbiddenWords(fixedTitle);
  fixedMetaDescription = removeForbiddenWords(fixedMetaDescription);

  // タイトルが長すぎる場合は切り詰め
  if (fixedTitle.length > settings.article.titleMaxLength) {
    fixedTitle = fixedTitle.substring(0, settings.article.titleMaxLength - 3) + '...';
  }

  // メタディスクリプションが長すぎる場合は切り詰め
  if (fixedMetaDescription.length > settings.article.metaDescriptionLength + 20) {
    fixedMetaDescription = fixedMetaDescription.substring(0, settings.article.metaDescriptionLength - 3) + '...';
  }

  return {
    ...article,
    title: fixedTitle,
    metaDescription: fixedMetaDescription,
    content: fixedContent,
  };
}

// 文字数を取得
export function getCharacterCount(html: string): number {
  return stripHtml(html).length;
}

// 検証結果をフォーマット
export function formatValidationResult(result: ValidationResult): string {
  const lines: string[] = [];

  if (result.isValid) {
    lines.push('✅ 検証結果: 合格');
  } else {
    lines.push('❌ 検証結果: 不合格');
  }

  if (result.errors.length > 0) {
    lines.push('');
    lines.push('【エラー】');
    result.errors.forEach((e, i) => lines.push(`  ${i + 1}. ${e}`));
  }

  if (result.warnings.length > 0) {
    lines.push('');
    lines.push('【警告】');
    result.warnings.forEach((w, i) => lines.push(`  ${i + 1}. ${w}`));
  }

  return lines.join('\n');
}
