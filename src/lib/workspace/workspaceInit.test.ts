// 責務: workspaceInit.ts（初期ワークスペース決定ロジックおよびセッション初期化）の単体テスト
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { get } from 'svelte/store';
import { resolveInitialWorkspaceIndex, initializeWorkspaceSession } from './workspaceInit';
import { createDefaultWorkspace } from './workspaceManager';
import { setStartupMode, setStartupWorkspaceId, getLastWorkspaceId } from '../settings/startupSettings';
import { workspacesStore, currentWorkspaceIndex, openTabs, activeTabId } from '../stores';
import type { Workspace } from '../tauri/generated';

function makeWorkspaces(): Workspace[] {
  return [
    createDefaultWorkspace({ id: 'lib-1', name: 'ライブラリ', category: 'Library' }),
    createDefaultWorkspace({ id: 'ws-1', name: '仕事', category: 'Active' }),
    createDefaultWorkspace({ id: 'ws-2', name: '個人', category: 'Active' }),
    createDefaultWorkspace({ id: 'ws-3', name: '検証', category: 'Active' }),
  ];
}

describe('workspaceInit.ts のテスト', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(invoke).mockReset();
    workspacesStore.set([]);
    currentWorkspaceIndex.set(0);
    openTabs.set([]);
    activeTabId.set(null);
  });

  describe('resolveInitialWorkspaceIndex', () => {
    it('URLパラメータ ?ws= が有効なインデックスなら起動設定より最優先されること', () => {
      const workspaces = makeWorkspaces();
      const index = resolveInitialWorkspaceIndex(workspaces, {
        searchQuery: '?ws=3',
        startupMode: 'fixed',
        fixedWorkspaceId: 'ws-1',
        lastWorkspaceId: 'ws-2',
      });
      expect(index).toBe(3);
    });

    it('URLパラメータ ?ws= が範囲外・負数・非数値の場合は無視して起動設定にフォールバックすること', () => {
      const workspaces = makeWorkspaces();

      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '?ws=99',
          startupMode: 'fixed',
          fixedWorkspaceId: 'ws-2',
          lastWorkspaceId: 'ws-3',
        })
      ).toBe(2);

      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '?ws=-1',
          startupMode: 'last',
          fixedWorkspaceId: 'ws-2',
          lastWorkspaceId: 'ws-3',
        })
      ).toBe(3);

      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '?ws=1abc',
          startupMode: 'last',
          fixedWorkspaceId: null,
          lastWorkspaceId: 'ws-2',
        })
      ).toBe(2);
    });

    it('startupMode が "fixed" で一致する Active ワークスペースがあればそのインデックスを返すこと', () => {
      const workspaces = makeWorkspaces();
      const index = resolveInitialWorkspaceIndex(workspaces, {
        searchQuery: '',
        startupMode: 'fixed',
        fixedWorkspaceId: 'ws-2',
        lastWorkspaceId: 'ws-3',
      });
      expect(index).toBe(2);
    });

    it('startupMode が "fixed" で対象が削除済みまたは Active 以外なら last を経由せず最初の Active にフォールバックすること', () => {
      const workspaces = makeWorkspaces();

      // 削除済みID
      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '',
          startupMode: 'fixed',
          fixedWorkspaceId: 'ws-deleted',
          lastWorkspaceId: 'ws-3',
        })
      ).toBe(1);

      // Library (Active以外) のID
      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '',
          startupMode: 'fixed',
          fixedWorkspaceId: 'lib-1',
          lastWorkspaceId: 'ws-3',
        })
      ).toBe(1);
    });

    it('startupMode が "last" で一致する Active ワークスペースがあればそのインデックスを返すこと', () => {
      const workspaces = makeWorkspaces();
      const index = resolveInitialWorkspaceIndex(workspaces, {
        searchQuery: '',
        startupMode: 'last',
        fixedWorkspaceId: 'ws-1',
        lastWorkspaceId: 'ws-3',
      });
      expect(index).toBe(3);
    });

    it('startupMode が "last" で一致するワークスペースが削除済み・Active 以外なら最初の Active にフォールバックすること', () => {
      const workspaces = makeWorkspaces();
      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '',
          startupMode: 'last',
          fixedWorkspaceId: null,
          lastWorkspaceId: 'ws-missing',
        })
      ).toBe(1);

      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '',
          startupMode: 'last',
          fixedWorkspaceId: null,
          lastWorkspaceId: 'lib-1',
        })
      ).toBe(1);
    });

    it('Active なワークスペースが1つもない場合は 0 を返すこと', () => {
      const librariesOnly = [
        createDefaultWorkspace({ id: 'lib-1', name: 'Lib1', category: 'Library' }),
        createDefaultWorkspace({ id: 'lib-2', name: 'Lib2', category: 'Library' }),
      ];
      const index = resolveInitialWorkspaceIndex(librariesOnly, {
        searchQuery: '',
        startupMode: 'last',
        fixedWorkspaceId: null,
        lastWorkspaceId: null,
      });
      expect(index).toBe(0);
    });

    it('ワークスペース配列が空の場合は 0 を返すこと', () => {
      const index = resolveInitialWorkspaceIndex([], {
        searchQuery: '?ws=0',
        startupMode: 'last',
        fixedWorkspaceId: null,
        lastWorkspaceId: null,
      });
      expect(index).toBe(0);
    });
  });

  describe('initializeWorkspaceSession', () => {
    it('固定モードで起動した場合、該当ワークスペースで初期化され LAST_WORKSPACE_ID にも記録されること', async () => {
      const workspaces = makeWorkspaces();
      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'load_workspaces') return workspaces;
        return undefined;
      });

      setStartupMode('fixed');
      setStartupWorkspaceId('ws-2');

      await initializeWorkspaceSession('');

      expect(get(currentWorkspaceIndex)).toBe(2);
      expect(getLastWorkspaceId()).toBe('ws-2');
    });

    it('?ws= パラメータ付きで起動した場合、起動設定より優先され LAST_WORKSPACE_ID も更新されること', async () => {
      const workspaces = makeWorkspaces();
      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'load_workspaces') return workspaces;
        return undefined;
      });

      setStartupMode('fixed');
      setStartupWorkspaceId('ws-1');

      await initializeWorkspaceSession('?ws=3');

      expect(get(currentWorkspaceIndex)).toBe(3);
      expect(getLastWorkspaceId()).toBe('ws-3');
    });
  });
});
