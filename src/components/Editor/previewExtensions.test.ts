// 責務: previewExtensions（プレビュー表示拡張・Wikiリンク解決）の単体テスト

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';
import {
  toggleTaskMarkdown,
  toggleHeadingCollapse,
  handleWikiLinkClick,
  handleTagClick,
  openWikiLinkTarget,
  openTagSearch,
} from './previewExtensions';
import {
  workspacesStore,
  currentWorkspaceIndex,
  openTabs,
  activeTabId,
  searchState,
} from '../../lib/stores';
import { createDefaultWorkspace } from '../../lib/workspace/workspaceManager';

describe('previewExtensions - toggleTaskMarkdown', () => {
  it('0番目の未完了タスクを完了状態にトグルすること', () => {
    const input = '- [ ] Task 1\n- [ ] Task 2';
    const expected = '- [x] Task 1\n- [ ] Task 2';
    expect(toggleTaskMarkdown(input, 0)).toBe(expected);
  });

  it('1番目の完了タスクを未完了状態にトグルすること', () => {
    const input = '- [x] Task 1\n- [x] Task 2';
    const expected = '- [x] Task 1\n- [ ] Task 2';
    expect(toggleTaskMarkdown(input, 1)).toBe(expected);
  });

  it('ネストされた2番目（インデックス1）のタスクのみ正確にトグルされること', () => {
    const input = '- [ ] tst\n  - [ ] tes';
    const expected = '- [ ] tst\n  - [x] tes';
    expect(toggleTaskMarkdown(input, 1)).toBe(expected);
  });

  it('コードブロック内のタスクは無視されること', () => {
    const input = '```\n- [ ] Code Task\n```\n- [ ] Real Task';
    const expected = '```\n- [ ] Code Task\n```\n- [x] Real Task';
    expect(toggleTaskMarkdown(input, 0)).toBe(expected);
  });
});

describe('previewExtensions - toggleHeadingCollapse', () => {
  it('H2が折りたたまれた状態でH1を閉じ→開いた時、H2配下の非表示状態が維持されること', () => {
    // 擬似DOMの作成
    const container = document.createElement('div');
    const h1 = document.createElement('h1');
    const p1 = document.createElement('p');
    const h2 = document.createElement('h2');
    const p2 = document.createElement('p');

    container.appendChild(h1);
    container.appendChild(p1);
    container.appendChild(h2);
    container.appendChild(p2);

    // 1. H2を折りたたむ
    toggleHeadingCollapse(h2);
    expect(h2.classList.contains('is-collapsed')).toBe(true);
    expect(p2.classList.contains('collapsed-child')).toBe(true);

    // 2. H1を折りたたむ（全員非表示）
    toggleHeadingCollapse(h1);
    expect(p1.classList.contains('collapsed-child')).toBe(true);
    expect(h2.classList.contains('collapsed-child')).toBe(true);

    // 3. H1を再展開する（H2の中身p2は折りたたまれたまま維持されるべき）
    toggleHeadingCollapse(h1);
    expect(p1.classList.contains('collapsed-child')).toBe(false);
    expect(h2.classList.contains('collapsed-child')).toBe(false);
    expect(p2.classList.contains('collapsed-child')).toBe(true); // ★ 正常に非表示が維持されている
  });
});

describe('previewExtensions - handleWikiLinkClick', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'read_file_content') return '# Note Content';
      if (cmd === 'load_workspaces') return [];
      return undefined;
    });

    workspacesStore.set([]);
    currentWorkspaceIndex.set(0);
    openTabs.set([]);
    activeTabId.set(null);
    searchState.set({
      query: '',
      searchByFilename: false,
      results: [],
      hasSearched: false,
      sortKey: 'updated',
      sortOrder: 'desc',
      autoRunSearch: false,
    });
  });

  it('同じ実体パスのファイルがツリー内に二重取り込みされていても1件と認識し、検索へ飛ばさず直接開くこと', async () => {
    const ws = createDefaultWorkspace({
      id: 'ws-1',
      name: 'Main',
      nodes: [
        { type: 'File', name: 'TargetNote.md', path: 'C:\\Vault\\TargetNote.md', created: 1, modified: 1 },
        {
          type: 'Folder',
          name: 'SmartFolder',
          children: [
            { type: 'File', name: 'TargetNote.md', path: 'c:/vault//targetnote.md/', created: 1, modified: 1 },
          ],
        },
      ],
    });
    workspacesStore.set([ws]);
    currentWorkspaceIndex.set(0);

    const linkEl = document.createElement('a');
    linkEl.setAttribute('data-wiki-target', 'TargetNote');

    await handleWikiLinkClick(linkEl);

    const tabs = get(openTabs);
    expect(tabs).toHaveLength(1);
    expect(tabs[0].path).toBe('C:\\Vault\\TargetNote.md');
    expect(tabs[0].content).toBe('# Note Content');
    expect(get(searchState).hasSearched).toBe(false);
    expect(invoke).toHaveBeenCalledWith('read_file_content', { path: 'C:\\Vault\\TargetNote.md' });
  });

  it('同じファイル名でも別パスのファイルが2件ある場合は重複とみなし、検索タブへ遷移すること', async () => {
    const ws = createDefaultWorkspace({
      id: 'ws-1',
      name: 'Main',
      nodes: [
        { type: 'File', name: 'Common.md', path: 'C:\\Vault\\DirA\\Common.md', created: 1, modified: 1 },
        { type: 'File', name: 'Common.md', path: 'C:\\Vault\\DirB\\Common.md', created: 2, modified: 2 },
      ],
    });
    workspacesStore.set([ws]);
    currentWorkspaceIndex.set(0);

    const linkEl = document.createElement('a');
    linkEl.setAttribute('data-wiki-target', 'Common');

    await handleWikiLinkClick(linkEl);

    const tabs = get(openTabs);
    expect(tabs.some((t) => t.path === '__SEARCH__')).toBe(true);
    const sState = get(searchState);
    expect(sState.hasSearched).toBe(true);
    expect(sState.searchByFilename).toBe(true);
    expect(sState.query).toBe('Common');
    expect(sState.results).toHaveLength(2);
  });

  it('同一実体パスのファイルがすでに別表記パスでタブに開かれている場合は新規読込せず既存タブへ切り替えること', async () => {
    const ws = createDefaultWorkspace({
      id: 'ws-1',
      name: 'Main',
      nodes: [
        { type: 'File', name: 'Existing.md', path: 'C:\\Vault\\Existing.md', created: 1, modified: 1 },
        { type: 'File', name: 'Existing.md', path: 'c:/vault/existing.md', created: 1, modified: 1 },
      ],
    });
    workspacesStore.set([ws]);
    currentWorkspaceIndex.set(0);
    openTabs.set([
      {
        id: 'tab-existing',
        path: 'c:/vault/existing.md',
        title: 'Existing.md',
        content: 'cached',
        isEditing: false,
        isDirty: false,
      },
    ]);
    activeTabId.set('tab-other');

    const linkEl = document.createElement('a');
    linkEl.setAttribute('data-wiki-target', 'Existing');

    await handleWikiLinkClick(linkEl);

    expect(get(activeTabId)).toBe('tab-existing');
    expect(invoke).not.toHaveBeenCalledWith('read_file_content', expect.anything());
  });
});

describe('previewExtensions - openWikiLinkTarget & openTagSearch', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === 'read_file_content') return '# Linked Note';
      if (cmd === 'load_workspaces') return [];
      return undefined;
    });

    workspacesStore.set([]);
    currentWorkspaceIndex.set(0);
    openTabs.set([]);
    activeTabId.set(null);
    searchState.set({
      query: '',
      searchByFilename: false,
      results: [],
      hasSearched: false,
      sortKey: 'updated',
      sortOrder: 'desc',
      autoRunSearch: false,
    });
  });

  it('openWikiLinkTarget が見出し/ブロック付きターゲット文字列でも対象ノートを開けること', async () => {
    const ws = createDefaultWorkspace({
      id: 'ws-1',
      name: 'Main',
      nodes: [
        { type: 'File', name: 'Memo.md', path: 'C:\\Vault\\Memo.md', created: 1, modified: 1 },
      ],
    });
    workspacesStore.set([ws]);
    currentWorkspaceIndex.set(0);

    await openWikiLinkTarget('Memo#見出し');

    const tabs = get(openTabs);
    expect(tabs).toHaveLength(1);
    expect(tabs[0].path).toBe('C:\\Vault\\Memo.md');
    expect(tabs[0].content).toBe('# Linked Note');
  });

  it('openTagSearch と handleTagClick がタグ検索タブを開き autoRunSearch を立てること', () => {
    openTagSearch('#project/sub');

    const tabs = get(openTabs);
    expect(tabs.some((t) => t.path === '__SEARCH__')).toBe(true);
    expect(get(searchState)).toMatchObject({
      query: '#project/sub',
      searchByFilename: false,
      hasSearched: false,
      autoRunSearch: true,
    });

    const tagEl = document.createElement('span');
    tagEl.setAttribute('data-tag', 'work');
    handleTagClick(tagEl);

    expect(get(searchState)).toMatchObject({
      query: '#work',
      searchByFilename: false,
      autoRunSearch: true,
    });
  });
});