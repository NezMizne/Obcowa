// 責務: treeUtils関数の単体テスト
import { describe, it, expect } from 'vitest';
import {
  buildFilenameIndex,
  searchFilesByName,
  extractFilePaths,
  type TreeNodeLike,
} from './treeUtils';

describe('treeUtils', () => {
  describe('buildFilenameIndex', () => {
    it('全く同じ実体パスのファイルが複数箇所に取り込まれていても1件として登録されること', () => {
      const nodes: TreeNodeLike[] = [
        {
          type: 'Folder',
          name: 'Work',
          children: [
            { type: 'File', name: 'Note.md', path: 'C:\\Vault\\Work\\Note.md', created: 1, modified: 1 },
          ],
        },
        {
          type: 'Folder',
          name: 'SmartFolder',
          children: [
            { type: 'File', name: 'Note.md', path: 'C:\\Vault\\Work\\Note.md', created: 1, modified: 1 },
          ],
        },
      ];

      const index = buildFilenameIndex(nodes);
      const matches = index.get('note') ?? [];
      expect(matches).toHaveLength(1);
      expect(matches[0].path).toBe('C:\\Vault\\Work\\Note.md');
    });

    it('区切り文字・大文字小文字・連続/末尾スラッシュ等の表記ゆれがある同一パスも1件として扱われること', () => {
      const nodes: TreeNodeLike[] = [
        { type: 'File', name: 'Daily.md', path: 'C:\\Vault\\Notes\\Daily.md', created: 1, modified: 1 },
        {
          type: 'Folder',
          name: 'Shortcut',
          children: [
            { type: 'File', name: 'Daily.md', path: 'c:/vault//notes/daily.md/', created: 1, modified: 1 },
          ],
        },
      ];

      const index = buildFilenameIndex(nodes);
      const matches = index.get('daily') ?? [];
      expect(matches).toHaveLength(1);
    });

    it('異なるパスでファイル名だけが同じ場合は別ファイルとして2件登録されること', () => {
      const nodes: TreeNodeLike[] = [
        {
          type: 'Folder',
          name: 'ProjectA',
          children: [
            { type: 'File', name: 'README.md', path: 'C:\\Vault\\ProjectA\\README.md', created: 1, modified: 1 },
          ],
        },
        {
          type: 'Folder',
          name: 'ProjectB',
          children: [
            { type: 'File', name: 'README.md', path: 'C:\\Vault\\ProjectB\\README.md', created: 1, modified: 1 },
          ],
        },
      ];

      const index = buildFilenameIndex(nodes);
      const matches = index.get('readme') ?? [];
      expect(matches).toHaveLength(2);
    });
  });

  describe('searchFilesByName', () => {
    it('同一パス（完全一致・表記ゆれ含む）の重複ノードを1件のみ返すこと', () => {
      const nodes: TreeNodeLike[] = [
        { type: 'File', name: 'Meeting.md', path: 'C:\\Vault\\Meeting.md', created: 10, modified: 20 },
        {
          type: 'Folder',
          name: 'Smart',
          children: [
            { type: 'File', name: 'Meeting.md', path: 'c:/vault//meeting.md', created: 10, modified: 20 },
            { type: 'File', name: 'Meeting.md', path: 'C:\\Vault\\Meeting.md', created: 10, modified: 20 },
          ],
        },
      ];

      const results = searchFilesByName(nodes, 'meeting');
      expect(results).toHaveLength(1);
      expect(results[0].path).toBe('C:\\Vault\\Meeting.md');
      expect(results[0].name).toBe('Meeting.md');
    });

    it('異なるパスでファイル名だけが一致する場合は複数件返すこと', () => {
      const nodes: TreeNodeLike[] = [
        { type: 'File', name: 'Index.md', path: 'C:\\Vault\\A\\Index.md', created: 1, modified: 1 },
        { type: 'File', name: 'Index.md', path: 'C:\\Vault\\B\\Index.md', created: 2, modified: 2 },
      ];

      const results = searchFilesByName(nodes, 'index');
      expect(results).toHaveLength(2);
      expect(results.map((r) => r.path)).toEqual([
        'C:\\Vault\\A\\Index.md',
        'C:\\Vault\\B\\Index.md',
      ]);
    });

    it('空白のみのクエリでは空配列を返すこと', () => {
      const nodes: TreeNodeLike[] = [
        { type: 'File', name: 'Test.md', path: '/test.md', created: 1, modified: 1 },
      ];
      expect(searchFilesByName(nodes, '   ')).toEqual([]);
    });
  });

  describe('extractFilePaths', () => {
    it('完全一致および表記ゆれのある同一パスを正規化基準で重複排除し、元の実パスを1つ保持すること', () => {
      const nodes: TreeNodeLike[] = [
        { type: 'File', name: 'Alpha.md', path: 'C:\\Vault\\Docs\\Alpha.md' },
        {
          type: 'Folder',
          name: 'Smart',
          children: [
            { type: 'File', name: 'Alpha.md', path: 'c:/vault//docs/alpha.md/' },
            { type: 'File', name: 'Alpha.md', path: 'C:\\Vault\\Docs\\Alpha.md' },
            { type: 'File', name: 'Beta.md', original_path: '/Vault/Docs/Beta.md' },
            { type: 'File', name: 'Beta.md', path: '/vault/docs//beta.md' },
          ],
        },
      ];

      const paths = extractFilePaths(nodes);
      expect(paths).toEqual([
        'C:\\Vault\\Docs\\Alpha.md',
        '/Vault/Docs/Beta.md',
      ]);
    });

    it('ファイル名が同じでも実体パスが異なれば両方返すこと', () => {
      const nodes: TreeNodeLike[] = [
        { type: 'File', name: 'Note.md', path: 'C:\\Vault\\One\\Note.md' },
        { type: 'File', name: 'Note.md', path: 'C:\\Vault\\Two\\Note.md' },
      ];

      const paths = extractFilePaths(nodes);
      expect(paths).toEqual([
        'C:\\Vault\\One\\Note.md',
        'C:\\Vault\\Two\\Note.md',
      ]);
    });
  });
});