// 責務: workspaceInit.ts（初期ワークスペース決定ロジックおよびセッション初期化）の単体テスト
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { get } from 'svelte/store';
import { resolveInitialWorkspaceIndex, initializeWorkspaceSession } from './workspaceInit';
import { createDefaultWorkspace } from './workspaceManager';
import { setStartupMode, setStartupWorkspaceId, getLastWorkspaceId } from '../settings/startupSettings';
import { workspacesStore, currentWorkspaceIndex, openTabs, activeTabId } from '../stores';
import type { VirtualNode, Workspace } from '../tauri/generated';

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
    it('URLパラメータ ?wsId= が有効な Active ワークスペースIDなら起動設定より最優先されること', () => {
      const workspaces = makeWorkspaces();
      const index = resolveInitialWorkspaceIndex(workspaces, {
        searchQuery: '?wsId=ws-3',
        startupMode: 'fixed',
        fixedWorkspaceId: 'ws-1',
        lastWorkspaceId: 'ws-2',
      });
      expect(index).toBe(3);
    });

    it('URLパラメータ ?wsId= が空・存在しないID・Active以外のIDの場合は無視して起動設定にフォールバックすること', () => {
      const workspaces = makeWorkspaces();

      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '?wsId=',
          startupMode: 'fixed',
          fixedWorkspaceId: 'ws-2',
          lastWorkspaceId: 'ws-3',
        })
      ).toBe(2);

      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '?wsId=ws-missing',
          startupMode: 'last',
          fixedWorkspaceId: 'ws-2',
          lastWorkspaceId: 'ws-3',
        })
      ).toBe(3);

      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '?wsId=lib-1',
          startupMode: 'last',
          fixedWorkspaceId: null,
          lastWorkspaceId: 'ws-2',
        })
      ).toBe(2);
    });

    it('廃止された ?ws= パラメータが渡されても無視され、起動設定に従うこと', () => {
      const workspaces = makeWorkspaces();
      expect(
        resolveInitialWorkspaceIndex(workspaces, {
          searchQuery: '?ws=3',
          startupMode: 'fixed',
          fixedWorkspaceId: 'ws-1',
          lastWorkspaceId: 'ws-2',
        })
      ).toBe(1);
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
        searchQuery: '?wsId=ws-1',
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

    it('?wsId= パラメータ付きで起動した場合、起動設定より優先され LAST_WORKSPACE_ID も更新されること', async () => {
      const workspaces = makeWorkspaces();
      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'load_workspaces') return workspaces;
        return undefined;
      });

      setStartupMode('fixed');
      setStartupWorkspaceId('ws-1');

      await initializeWorkspaceSession('?wsId=ws-3');

      expect(get(currentWorkspaceIndex)).toBe(3);
      expect(getLastWorkspaceId()).toBe('ws-3');
    });

    it('バックグラウンドツリー更新完了前に他処理で更新された saved_tabs と active_tab_id が上書きされず保持されること', async () => {
      let resolveReadDir!: (nodes: VirtualNode[]) => void;
      const deferredReadDir = new Promise<VirtualNode[]>((resolve) => {
        resolveReadDir = resolve;
      });

      const workspaces = makeWorkspaces();
      workspaces[1] = createDefaultWorkspace({
        id: 'ws-1',
        name: '仕事',
        category: 'Active',
        nodes: [
          {
            type: 'Folder',
            name: 'Notes',
            original_path: '/notes',
            children: [],
          },
        ],
        saved_tabs: [
          { id: 'old-tab', path: '/notes/old.md', title: 'old.md', isEditing: false },
        ],
        active_tab_id: 'old-tab',
      });

      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'load_workspaces') return workspaces;
        if (cmd === 'read_directory') return deferredReadDir;
        if (cmd === 'read_file_content') return 'old body';
        return undefined;
      });

      setStartupMode('fixed');
      setStartupWorkspaceId('ws-1');

      await initializeWorkspaceSession('');

      // バックグラウンドの read_directory 完了前に、別処理で saved_tabs と active_tab_id が更新された状態を模擬
      const updatedTabs = [
        { id: 'user-tab', path: '/notes/user.md', title: 'user.md', isEditing: false },
      ];
      workspacesStore.update((wsList) =>
        wsList.map((w) =>
          w.id === 'ws-1'
            ? { ...w, saved_tabs: updatedTabs, active_tab_id: 'user-tab' }
            : w
        )
      );

      // バックグラウンドツリー更新が完了
      resolveReadDir([
        {
          type: 'File',
          name: 'refreshed.md',
          path: '/notes/refreshed.md',
          created: 100,
          modified: 200,
        },
      ]);

      await vi.waitFor(() => {
        const ws1 = get(workspacesStore).find((w) => w.id === 'ws-1');
        const folder = ws1?.nodes[0];
        expect(folder?.type).toBe('Folder');
        if (folder?.type === 'Folder') {
          expect(folder.children).toHaveLength(1);
          expect(folder.children[0].name).toBe('refreshed.md');
        }
      });

      const ws1After = get(workspacesStore).find((w) => w.id === 'ws-1');
      expect(ws1After?.saved_tabs).toEqual(updatedTabs);
      expect(ws1After?.active_tab_id).toBe('user-tab');
    });

    it('startup_file_mode が "dashboard" の場合、起動時に既存タブに加えてダッシュボードが開きアクティブになること', async () => {
      const workspaces = makeWorkspaces();
      workspaces[1] = createDefaultWorkspace({
        id: 'ws-1',
        name: '仕事',
        category: 'Active',
        saved_tabs: [{ id: 'saved-1', path: '/notes/saved.md', title: 'saved.md', isEditing: false }],
        active_tab_id: 'saved-1',
        startup_file_mode: 'dashboard',
      });

      vi.mocked(invoke).mockImplementation(async (cmd) => {
        if (cmd === 'load_workspaces') return workspaces;
        if (cmd === 'read_file_content') return 'saved body';
        if (cmd === 'load_dashboard') return 'dashboard body';
        return undefined;
      });

      setStartupMode('fixed');
      setStartupWorkspaceId('ws-1');

      await initializeWorkspaceSession('');

      const tabs = get(openTabs);
      expect(tabs.map((t) => t.id)).toEqual(['saved-1', 'dashboard-ws-1']);
      expect(tabs[1]).toMatchObject({
        path: '__DASHBOARD__ws-1',
        title: 'Dashboard: 仕事',
        content: 'dashboard body',
        isDashboard: true,
        isEditing: false,
      });
      expect(get(activeTabId)).toBe('dashboard-ws-1');
    });

    it('startup_file_mode が "file" の場合、起動時に既存タブに加えて指定ファイルが開きアクティブになること', async () => {
      const workspaces = makeWorkspaces();
      workspaces[1] = createDefaultWorkspace({
        id: 'ws-1',
        name: '仕事',
        category: 'Active',
        saved_tabs: [{ id: 'saved-1', path: 'C:\\notes\\saved.md', title: 'saved.md', isEditing: false }],
        active_tab_id: 'saved-1',
        startup_file_mode: 'file',
        startup_file_path: 'C:\\notes\\start.md',
      });

      vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'load_workspaces') return workspaces;
        if (cmd === 'read_file_content') {
          const p = (args as { path: string }).path;
          return `body:${p}`;
        }
        return undefined;
      });

      setStartupMode('fixed');
      setStartupWorkspaceId('ws-1');

      await initializeWorkspaceSession('');

      const tabs = get(openTabs);
      expect(tabs).toHaveLength(2);
      expect(tabs[0].id).toBe('saved-1');
      expect(tabs[1]).toMatchObject({
        path: 'C:\\notes\\start.md',
        title: 'start.md',
        content: 'body:C:\\notes\\start.md',
        isEditing: false,
        isDirty: false,
        lastModified: 0,
      });
      expect(get(activeTabId)).toBe(tabs[1].id);
    });
  });
});
