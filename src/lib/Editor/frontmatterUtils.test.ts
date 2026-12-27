// 責務: frontmatterUtils.ts の分離・パース・シリアライズ・更新・Wikiリンク解析の網羅的単体テスト

import { describe, it, expect } from 'vitest';
import {
  splitFrontmatter,
  parseFrontmatterProperties,
  serializeFrontmatterProperties,
  updateFrontmatterInContent,
  parsePropertyWikiLinks,
  type FrontmatterProperty,
} from './frontmatterUtils';

describe('frontmatterUtils - splitFrontmatter', () => {
  it('LF改行とBOMを保ったままフロントマターと本文を分離できること', () => {
    const content = '\uFEFF---\ntitle: Hello\n---\n\n本文です';
    const result = splitFrontmatter(content);
    expect(result.hasFrontmatter).toBe(true);
    expect(result.bom).toBe('\uFEFF');
    expect(result.eol).toBe('\n');
    expect(result.yamlText).toBe('title: Hello');
    expect(result.closingNewline).toBe('\n');
    expect(result.body).toBe('\n本文です');
  });

  it('CRLF改行を正しく検出し保持できること', () => {
    const content = '---\r\ntitle: CRLF\r\n---\r\nBody\r\n---\r\nHR';
    const result = splitFrontmatter(content);
    expect(result.hasFrontmatter).toBe(true);
    expect(result.eol).toBe('\r\n');
    expect(result.yamlText).toBe('title: CRLF');
    expect(result.closingNewline).toBe('\r\n');
    expect(result.body).toBe('Body\r\n---\r\nHR');
  });

  it('空のフロントマターを本文の水平線(---)を巻き込まず分離できること', () => {
    const content = '---\n---\n本文\n\n---\n区切り後';
    const result = splitFrontmatter(content);
    expect(result.hasFrontmatter).toBe(true);
    expect(result.yamlText).toBe('');
    expect(result.body).toBe('本文\n\n---\n区切り後');
  });

  it('フロントマターがないテキストでも正しく判定し本文中の---を誤認識しないこと', () => {
    const content = '見出し\n\n---\n\n本文';
    const result = splitFrontmatter(content);
    expect(result.hasFrontmatter).toBe(false);
    expect(result.yamlText).toBe('');
    expect(result.body).toBe(content);
  });

  it('閉じ---がない先頭の---はフロントマターとみなさないこと', () => {
    const content = '---\ntitle: unclosed\n本文';
    const result = splitFrontmatter(content);
    expect(result.hasFrontmatter).toBe(false);
    expect(result.body).toBe(content);
  });
});

describe('frontmatterUtils - parseFrontmatterProperties', () => {
  it('スカラー型（text, boolean, number, date, 空値）を正確にパースできること', () => {
    const yaml = [
      'title: My Note',
      'published: true',
      'draft: false',
      'count: 42',
      'score: -3.5',
      'created: 2026-12-24',
      'empty:',
      'quotedNum: "123"',
      'quotedBool: "true"',
      'related: "[[TargetPage|別名]]"',
    ].join('\n');

    const props = parseFrontmatterProperties(yaml);
    expect(props).toEqual([
      { key: 'title', type: 'text', value: 'My Note', items: [] },
      { key: 'published', type: 'boolean', value: 'true', items: [] },
      { key: 'draft', type: 'boolean', value: 'false', items: [] },
      { key: 'count', type: 'number', value: '42', items: [] },
      { key: 'score', type: 'number', value: '-3.5', items: [] },
      { key: 'created', type: 'date', value: '2026-12-24', items: [] },
      { key: 'empty', type: 'text', value: '', items: [] },
      { key: 'quotedNum', type: 'text', value: '123', items: [] },
      { key: 'quotedBool', type: 'text', value: 'true', items: [] },
      { key: 'related', type: 'text', value: '[[TargetPage|別名]]', items: [] },
    ]);
  });

  it('インライン配列・複数行リスト・tags/tagを正確にパースできること', () => {
    const yaml = [
      'tags: [alpha, "#beta", project/sub]',
      'tag:',
      '  - gamma',
      '  - delta',
      'links:',
      '  - "[[Page A]]"',
      '  - "[[Page B|エイリアス]]"',
      'aliases: [Alias1, "Alias, 2"]',
      'emptyList: []',
    ].join('\n');

    const props = parseFrontmatterProperties(yaml);
    expect(props).toEqual([
      { key: 'tags', type: 'tags', value: '', items: ['alpha', 'beta', 'project/sub'] },
      { key: 'tag', type: 'tags', value: '', items: ['gamma', 'delta'] },
      { key: 'links', type: 'list', value: '', items: ['[[Page A]]', '[[Page B|エイリアス]]'] },
      { key: 'aliases', type: 'list', value: '', items: ['Alias1', 'Alias, 2'] },
      { key: 'emptyList', type: 'list', value: '', items: [] },
    ]);
  });

  it('未対応のネスト構造・ブロックスカラー・コメントを raw として保持できること', () => {
    const yaml = [
      '# ヘッダーコメント',
      'title: Note',
      'meta:',
      '  author: Alice',
      '  year: 2026',
      'summary: |',
      '  複数行の',
      '  テキスト',
    ].join('\n');

    const props = parseFrontmatterProperties(yaml);
    expect(props).toHaveLength(4);
    expect(props[0]).toEqual({
      key: '',
      type: 'raw',
      value: '# ヘッダーコメント',
      items: [],
      rawText: '# ヘッダーコメント',
    });
    expect(props[1]).toEqual({
      key: 'title',
      type: 'text',
      value: 'Note',
      items: [],
    });
    expect(props[2].type).toBe('raw');
    expect(props[2].key).toBe('meta');
    expect(props[2].rawText).toBe('meta:\n  author: Alice\n  year: 2026');
    expect(props[3].type).toBe('raw');
    expect(props[3].key).toBe('summary');
    expect(props[3].rawText).toBe('summary: |\n  複数行の\n  テキスト');
  });
});

describe('frontmatterUtils - serializeFrontmatterProperties', () => {
  it('[[...]] を含む値をダブルクォートで安全に保護し、二重クォートしないこと', () => {
    const props: FrontmatterProperty[] = [
      { key: 'link', type: 'text', value: '[[TargetNote]]', items: [] },
      { key: 'alreadyQuoted', type: 'text', value: '"[[AlreadyQuoted]]"', items: [] },
      {
        key: 'refs',
        type: 'list',
        value: '',
        items: ['[[Note A]]', '[[Note B|表示名]]', 'plain text'],
      },
    ];

    const yaml = serializeFrontmatterProperties(props);
    expect(yaml).toContain('link: "[[TargetNote]]"');
    expect(yaml).toContain('alreadyQuoted: "[[AlreadyQuoted]]"');
    expect(yaml).not.toContain('""[[AlreadyQuoted]]""');
    expect(yaml).toContain('  - "[[Note A]]"');
    expect(yaml).toContain('  - "[[Note B|表示名]]"');
    expect(yaml).toContain('  - plain text');
  });

  it('tags / tag を tagUtils.ts および search_ops.rs 互換のリスト形式で出力すること', () => {
    const props: FrontmatterProperty[] = [
      { key: 'tags', type: 'tags', value: '', items: ['work', '#project/test', 'work'] },
      { key: 'published', type: 'boolean', value: 'true', items: [] },
      { key: 'priority', type: 'number', value: '1', items: [] },
      { key: 'due', type: 'date', value: '2026-12-31', items: [] },
    ];

    const yaml = serializeFrontmatterProperties(props);
    expect(yaml).toBe(
      [
        'tags:',
        '  - work',
        '  - project/test',
        'published: true',
        'priority: 1',
        'due: 2026-12-31',
      ].join('\n')
    );
  });

  it('text型の数値風/真偽値風文字列をクォートして型崩れを防ぐこと', () => {
    const props: FrontmatterProperty[] = [
      { key: 'code', type: 'text', value: '00123', items: [] },
      { key: 'flagText', type: 'text', value: 'true', items: [] },
    ];
    const yaml = serializeFrontmatterProperties(props);
    expect(yaml).toBe('code: "00123"\nflagText: "true"');
    expect(parseFrontmatterProperties(yaml)).toEqual(props);
  });
});

describe('frontmatterUtils - updateFrontmatterInContent', () => {
  it('フロントマターが存在しないテキストの先頭にCRLF/LFを保って新規生成できること', () => {
    const props: FrontmatterProperty[] = [
      { key: 'tags', type: 'tags', value: '', items: ['daily'] },
    ];
    const updatedLf = updateFrontmatterInContent('本文のみ', props);
    expect(updatedLf).toBe('---\ntags:\n  - daily\n---\n\n本文のみ');

    const updatedCrlf = updateFrontmatterInContent('1行目\r\n2行目', props);
    expect(updatedCrlf).toBe('---\r\ntags:\r\n  - daily\r\n---\r\n\r\n1行目\r\n2行目');
  });

  it('既存のフロントマターを置換し、BOM・改行コード・rawコメントを保持できること', () => {
    const original = '\uFEFF---\r\n# keep comment\r\nstatus: draft\r\n---\r\n\r\n本文';
    const parsed = parseFrontmatterProperties(splitFrontmatter(original).yamlText);
    const nextProps = parsed.map((p) =>
      p.key === 'status' ? { ...p, value: 'done' } : p
    );

    const updated = updateFrontmatterInContent(original, nextProps);
    expect(updated).toBe('\uFEFF---\r\n# keep comment\r\nstatus: done\r\n---\r\n\r\n本文');
  });

  it('プロパティが空になった場合はフロントマターブロックを除去すること', () => {
    const original = '---\ntitle: Temp\n---\n\n本文です';
    const updated = updateFrontmatterInContent(original, []);
    expect(updated).toBe('本文です');
  });
});

describe('frontmatterUtils - parsePropertyWikiLinks', () => {
  it('通常テキストと各種Wikiリンク記法を正確なトークン列に分割できること', () => {
    const tokens = parsePropertyWikiLinks(
      '参照: [[PageA]] / [[PageB|エイリアス]] / [[PageC#見出し]] / [[PageD^blk1]] / [[PageE#節^blk2|別名]] 終了'
    );

    expect(tokens).toEqual([
      { type: 'text', text: '参照: ' },
      { type: 'wikilink', raw: '[[PageA]]', target: 'PageA', display: 'PageA' },
      { type: 'text', text: ' / ' },
      { type: 'wikilink', raw: '[[PageB|エイリアス]]', target: 'PageB', display: 'エイリアス' },
      { type: 'text', text: ' / ' },
      {
        type: 'wikilink',
        raw: '[[PageC#見出し]]',
        target: 'PageC',
        heading: '見出し',
        display: 'PageC#見出し',
      },
      { type: 'text', text: ' / ' },
      {
        type: 'wikilink',
        raw: '[[PageD^blk1]]',
        target: 'PageD',
        blockId: 'blk1',
        display: 'PageD^blk1',
      },
      { type: 'text', text: ' / ' },
      {
        type: 'wikilink',
        raw: '[[PageE#節^blk2|別名]]',
        target: 'PageE',
        heading: '節',
        blockId: 'blk2',
        display: '別名',
      },
      { type: 'text', text: ' 終了' },
    ]);
  });

  it('空文字やWikiリンクを含まない文字列を正しく処理できること', () => {
    expect(parsePropertyWikiLinks('')).toEqual([]);
    expect(parsePropertyWikiLinks('通常テキスト')).toEqual([
      { type: 'text', text: '通常テキスト' },
    ]);
  });
});
