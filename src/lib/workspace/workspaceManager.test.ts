// 責務: workspaceManager.ts（ワークスペース生成・削除・ウィンドウ間同期ロジック）の単体テスト
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { get } from 'svelte/store';
import {
    createDefaultWorkspace,
    computeWorkspaceCreation,
    computeWorkspaceDeletion,
    resolveFallbackWorkspaceIndex,
    createWorkspace,
    deleteWorkspace,
    initWorkspaceSyncListener,
} from './workspaceManager';
import { workspacesStore, currentWorkspaceIndex, openTabs, activeTabId, searchState } from '../stores';
import {
    setStartupMode,
    setStartupWorkspaceId,
    setLastWorkspaceId,
    getStartupMode,
    getStartupWorkspaceId,
    getLastWorkspaceId,
} from '../settings/startupSettings';
import { APP_EVENTS } from '../tauri/events';
import type { Workspace } from '../tauri/generated';

function makeWorkspaces(): Workspace[] {
    return [
        createDefaultWorkspace({ id: 'lib-1', name: 'ライブラリ', category: 'Library' }),
        createDefaultWorkspace({ id: 'ws-1', name: '仕事', category: 'Active' }),
        createDefaultWorkspace({ id: 'ws-2', name: '個人', category: 'Active' }),
        createDefaultWorkspace({ id: 'ws-3', name: '検証', category: 'Active' }),
    ];
}

describe('workspaceManager.ts のテスト', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.mocked(invoke).mockReset();
        vi.mocked(emit).mockReset();
        vi.mocked(listen).mockReset();
        vi.mocked(invoke).mockResolvedValue(undefined);
        vi.mocked(emit).mockResolvedValue(undefined);
        vi.mocked(listen).mockResolvedValue(() => {});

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

    describe('computeWorkspaceCreation', () => {
        it('空白や空文字の場合は null を返すこと', () => {
            const workspaces = makeWorkspaces();
            expect(computeWorkspaceCreation(workspaces, '')).toBeNull();
            expect(computeWorkspaceCreation(workspaces, '   ')).toBeNull();
        });

        it('トリムされた名前で Active ワークスペースを末尾に追加し、そのインデックスを返すこと', () => {
            const workspaces = makeWorkspaces();
            const result = computeWorkspaceCreation(workspaces, '  新規WS  ', 'ws-new');

            expect(result).not.toBeNull();
            expect(result?.nextWorkspaces).toHaveLength(5);
            expect(result?.newWorkspace.id).toBe('ws-new');
            expect(result?.newWorkspace.name).toBe('新規WS');
            expect(result?.newWorkspace.category).toBe('Active');
            expect(result?.nextCurrentIndex).toBe(4);
        });
    });

    describe('resolveFallbackWorkspaceIndex', () => {
        it('最初の Active ワークスペースのインデックスを返すこと', () => {
            expect(resolveFallbackWorkspaceIndex(makeWorkspaces())).toBe(1);
        });

        it('Active が1件もない場合や空配列の場合は 0 を返すこと', () => {
            const librariesOnly = [
                createDefaultWorkspace({ id: 'lib-1', name: 'Lib1', category: 'Library' }),
            ];
            expect(resolveFallbackWorkspaceIndex(librariesOnly)).toBe(0);
            expect(resolveFallbackWorkspaceIndex([])).toBe(0);
        });
    });

    describe('computeWorkspaceDeletion', () => {
        it('表示中より前のインデックスを削除した場合、currentIndex が1つ繰り下がりタブ切替不要と判定されること', () => {
            const workspaces = makeWorkspaces();
            // currentIndex=2 (ws-2) 表示中に index=1 (ws-1) を削除
            const result = computeWorkspaceDeletion(workspaces, 1, 2);

            expect(result.canDelete).toBe(true);
            if (!result.canDelete) return;

            expect(result.nextWorkspaces.map((w) => w.id)).toEqual(['lib-1', 'ws-2', 'ws-3']);
            expect(result.nextCurrentIndex).toBe(1);
            expect(result.nextWorkspaces[result.nextCurrentIndex].id).toBe('ws-2');
            expect(result.isCurrentDeleted).toBe(false);
            expect(result.fallbackActiveWorkspaceId).toBe('ws-2');
        });

        it('表示中より後ろのインデックスを削除した場合、currentIndex が維持されること', () => {
            const workspaces = makeWorkspaces();
            // currentIndex=1 (ws-1) 表示中に index=3 (ws-3) を削除
            const result = computeWorkspaceDeletion(workspaces, 3, 1);

            expect(result.canDelete).toBe(true);
            if (!result.canDelete) return;

            expect(result.nextWorkspaces.map((w) => w.id)).toEqual(['lib-1', 'ws-1', 'ws-2']);
            expect(result.nextCurrentIndex).toBe(1);
            expect(result.isCurrentDeleted).toBe(false);
            expect(result.fallbackActiveWorkspaceId).toBe('ws-1');
        });

        it('表示中のワークスペース自体を削除した場合、先頭の Active へ切り替わり isCurrentDeleted=true となること', () => {
            const workspaces = makeWorkspaces();
            // currentIndex=2 (ws-2) 自身を削除 -> 残りの先頭Activeは ws-1 (index 1)
            const result = computeWorkspaceDeletion(workspaces, 2, 2);

            expect(result.canDelete).toBe(true);
            if (!result.canDelete) return;

            expect(result.nextWorkspaces.map((w) => w.id)).toEqual(['lib-1', 'ws-1', 'ws-3']);
            expect(result.nextCurrentIndex).toBe(1);
            expect(result.nextWorkspaces[result.nextCurrentIndex].id).toBe('ws-1');
            expect(result.isCurrentDeleted).toBe(true);
            expect(result.fallbackActiveWorkspaceId).toBe('ws-1');
        });

        it('末尾の Active ワークスペースを削除しても間に挟まった Library に誤遷移しないこと', () => {
            const workspaces = [
                createDefaultWorkspace({ id: 'ws-1', name: '仕事', category: 'Active' }),
                createDefaultWorkspace({ id: 'lib-1', name: 'Lib', category: 'Library' }),
                createDefaultWorkspace({ id: 'ws-2', name: '個人', category: 'Active' }),
            ];
            const result = computeWorkspaceDeletion(workspaces, 2, 2);

            expect(result.canDelete).toBe(true);
            if (!result.canDelete) return;

            expect(result.nextCurrentIndex).toBe(0);
            expect(result.nextWorkspaces[result.nextCurrentIndex].id).toBe('ws-1');
        });

        it('最後の Active ワークスペースは削除不可（last-active）となること', () => {
            const workspaces = [
                createDefaultWorkspace({ id: 'lib-1', name: 'Lib', category: 'Library' }),
                createDefaultWorkspace({ id: 'ws-1', name: '最後のWS', category: 'Active' }),
            ];
            const result = computeWorkspaceDeletion(workspaces, 1, 1);

            expect(result).toEqual({ canDelete: false, reason: 'last-active' });
        });

        it('範囲外インデックスの場合は削除不可（out-of-bounds）となること', () => {
            const workspaces = makeWorkspaces();
            expect(computeWorkspaceDeletion(workspaces, -1, 1)).toEqual({
                canDelete: false,
                reason: 'out-of-bounds',
            });
            expect(computeWorkspaceDeletion(workspaces, 99, 1)).toEqual({
                canDelete: false,
                reason: 'out-of-bounds',
            });
        });
    });

    describe('createWorkspace / deleteWorkspace', () => {
        it('createWorkspace で新規作成・タブ初期化・LAST_WORKSPACE_ID 更新・保存が行われること', async () => {
            workspacesStore.set(makeWorkspaces());
            currentWorkspaceIndex.set(1);
            openTabs.set([
                {
                    id: 'old-tab',
                    path: 'a.md',
                    title: 'a',
                    content: 'old',
                    isEditing: false,
                    isDirty: false,
                },
            ]);
            activeTabId.set('old-tab');

            const created = await createWorkspace('新しい作業');

            expect(created).not.toBeNull();
            expect(get(workspacesStore)).toHaveLength(5);
            expect(get(currentWorkspaceIndex)).toBe(4);
            expect(get(openTabs)).toEqual([]);
            expect(get(activeTabId)).toBeNull();
            expect(getLastWorkspaceId()).toBe(created?.id);
            expect(invoke).toHaveBeenCalledWith('save_workspaces', {
                workspaces: get(workspacesStore),
            });
            expect(emit).toHaveBeenCalledWith(APP_EVENTS.WORKSPACES_UPDATED);
        });

        it('deleteWorkspace で表示中より前のWSを削除したとき、インデックス補正され既存タブは維持されること', async () => {
            workspacesStore.set(makeWorkspaces());
            currentWorkspaceIndex.set(2); // ws-2
            openTabs.set([
                {
                    id: 'tab-ws2',
                    path: 'ws2.md',
                    title: 'ws2',
                    content: 'keep me',
                    isEditing: false,
                    isDirty: true,
                },
            ]);
            activeTabId.set('tab-ws2');

            const deleted = await deleteWorkspace(1); // ws-1 を削除

            expect(deleted).toBe(true);
            expect(get(currentWorkspaceIndex)).toBe(1);
            expect(get(workspacesStore)[get(currentWorkspaceIndex)].id).toBe('ws-2');
            expect(get(openTabs)).toHaveLength(1);
            expect(get(openTabs)[0].id).toBe('tab-ws2');
            expect(get(activeTabId)).toBe('tab-ws2');
        });

        it('deleteWorkspace で表示中のWS自体を削除したとき、タブがリセットされ遷移先WSのsaved_tabsが復元されること', async () => {
            const workspaces = makeWorkspaces();
            workspaces[1].saved_tabs = [
                { id: 'restored-1', path: '/notes/restored.md', title: 'restored', isEditing: false },
            ];
            workspaces[1].active_tab_id = 'restored-1';
            workspaces[1].search_sort_by = 'name';
            workspaces[1].search_sort_order = 'asc';

            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'read_file_content') return 'restored body';
                return undefined;
            });

            workspacesStore.set(workspaces);
            currentWorkspaceIndex.set(2); // ws-2
            openTabs.set([
                {
                    id: 'deleted-tab',
                    path: 'deleted.md',
                    title: 'deleted',
                    content: 'gone',
                    isEditing: false,
                    isDirty: false,
                },
            ]);
            activeTabId.set('deleted-tab');
            setStartupMode('fixed');
            setStartupWorkspaceId('ws-2');
            setLastWorkspaceId('ws-2');

            const deleted = await deleteWorkspace(2); // ws-2 自身を削除

            expect(deleted).toBe(true);
            expect(get(currentWorkspaceIndex)).toBe(1);
            expect(get(workspacesStore)[get(currentWorkspaceIndex)].id).toBe('ws-1');
            expect(get(openTabs)).toHaveLength(1);
            expect(get(openTabs)[0].id).toBe('restored-1');
            expect(get(openTabs)[0].content).toBe('restored body');
            expect(get(activeTabId)).toBe('restored-1');
            expect(get(searchState).sortKey).toBe('name');
            expect(get(searchState).sortOrder).toBe('asc');
            expect(getStartupMode()).toBe('last');
            expect(getStartupWorkspaceId()).toBeNull();
            expect(getLastWorkspaceId()).toBe('ws-1');
        });

        it('deleteWorkspace で最後の Active WS は削除できず false を返すこと', async () => {
            const workspaces = [
                createDefaultWorkspace({ id: 'lib-1', name: 'Lib', category: 'Library' }),
                createDefaultWorkspace({ id: 'ws-1', name: '最後のWS', category: 'Active' }),
            ];
            workspacesStore.set(workspaces);
            currentWorkspaceIndex.set(1);

            const deleted = await deleteWorkspace(1);

            expect(deleted).toBe(false);
            expect(get(workspacesStore)).toHaveLength(2);
            expect(invoke).not.toHaveBeenCalledWith('save_workspaces', expect.anything());
        });
    });

    describe('initWorkspaceSyncListener', () => {
        it('他ウィンドウで別WSが削除されてインデックスがズレても、同じIDを追従しタブは維持されること', async () => {
            let eventCallback: ((event: { payload: unknown }) => Promise<void>) | undefined;
            vi.mocked(listen).mockImplementation(async (_event, cb) => {
                eventCallback = cb as (event: { payload: unknown }) => Promise<void>;
                return () => {};
            });

            const initial = makeWorkspaces();
            workspacesStore.set(initial);
            currentWorkspaceIndex.set(2); // ws-2
            openTabs.set([
                {
                    id: 'keep-tab',
                    path: 'keep.md',
                    title: 'keep',
                    content: 'keep',
                    isEditing: false,
                    isDirty: false,
                },
            ]);
            activeTabId.set('keep-tab');

            await initWorkspaceSyncListener();

            // ws-1 が削除された最新データを返す
            const latest = [initial[0], initial[2], initial[3]];
            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'load_workspaces') return latest;
                return undefined;
            });

            await eventCallback?.({ payload: undefined });

            expect(get(workspacesStore).map((w) => w.id)).toEqual(['lib-1', 'ws-2', 'ws-3']);
            expect(get(currentWorkspaceIndex)).toBe(1);
            expect(get(openTabs)[0].id).toBe('keep-tab');
            expect(get(activeTabId)).toBe('keep-tab');
        });

        it('他ウィンドウから現在表示中のWSが削除された場合（newIndex === -1）、先頭の Active へフォールバックしタブが復元されること', async () => {
            let eventCallback: ((event: { payload: unknown }) => Promise<void>) | undefined;
            vi.mocked(listen).mockImplementation(async (_event, cb) => {
                eventCallback = cb as (event: { payload: unknown }) => Promise<void>;
                return () => {};
            });

            const initial = makeWorkspaces();
            workspacesStore.set(initial);
            currentWorkspaceIndex.set(2); // ws-2 を表示中
            openTabs.set([
                {
                    id: 'stale-tab',
                    path: 'stale.md',
                    title: 'stale',
                    content: 'stale',
                    isEditing: false,
                    isDirty: false,
                },
            ]);
            activeTabId.set('stale-tab');

            await initWorkspaceSyncListener();

            // ws-2 が削除され、ws-1 が先頭 Active として残っている状態
            const fallbackWs = {
                ...initial[1],
                saved_tabs: [
                    { id: 'ws1-tab', path: '/notes/ws1.md', title: 'ws1', isEditing: false },
                ],
                active_tab_id: 'ws1-tab',
            };
            const latest = [initial[0], fallbackWs, initial[3]];
            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'load_workspaces') return latest;
                if (cmd === 'read_file_content') return 'ws1 content';
                return undefined;
            });

            await eventCallback?.({ payload: undefined });

            expect(get(currentWorkspaceIndex)).toBe(1);
            expect(get(workspacesStore)[get(currentWorkspaceIndex)].id).toBe('ws-1');
            expect(get(openTabs)).toHaveLength(1);
            expect(get(openTabs)[0].id).toBe('ws1-tab');
            expect(get(openTabs)[0].content).toBe('ws1 content');
            expect(get(activeTabId)).toBe('ws1-tab');
        });
    });
});
