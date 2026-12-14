// 責務: workspaceSession.ts（タブ復元・activeTabId解決・タブ生成ヘルパー・セッション反映）の単体テスト
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { get } from 'svelte/store';
import { resolveActiveTabId, restoreTabs, applyWorkspaceSession } from './workspaceSession';
import { createDefaultWorkspace } from './workspaceManager';
import {
    workspacesStore,
    currentWorkspaceIndex,
    openTabs,
    activeTabId,
    searchState,
    createFileTabData,
    createDashboardTabData,
} from '../stores';

describe('workspaceSession.ts のテスト', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.mocked(invoke).mockReset();
        vi.mocked(invoke).mockResolvedValue(undefined);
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

    describe('createFileTabData / createDashboardTabData', () => {
        it('createFileTabData がファイルタブ用の既定フィールドを組み立てること', () => {
            const tab = createFileTabData({
                id: 'tab-1',
                path: '/notes/a.md',
                title: 'a.md',
                content: '# Hello',
            });

            expect(tab).toEqual({
                id: 'tab-1',
                path: '/notes/a.md',
                title: 'a.md',
                content: '# Hello',
                isEditing: false,
                isDirty: false,
                lastModified: 0,
                isConflict: false,
                isDashboard: false,
                workspaceId: undefined,
            });
        });

        it('createDashboardTabData がダッシュボード用の既定ID・パス・フラグを組み立てること', () => {
            const tab = createDashboardTabData({
                workspaceId: 'ws-1',
                workspaceName: '仕事',
                content: '```search\n```',
                lastModified: 12345,
            });

            expect(tab).toEqual({
                id: 'dashboard-ws-1',
                path: '__DASHBOARD__ws-1',
                title: 'Dashboard: 仕事',
                content: '```search\n```',
                isEditing: false,
                isDirty: false,
                lastModified: 12345,
                isConflict: false,
                isDashboard: true,
                workspaceId: 'ws-1',
            });
        });
    });

    describe('resolveActiveTabId', () => {
        it('preferredTabId が tabs 内に実在する場合はその ID を返すこと', () => {
            const tabs = [
                createFileTabData({ id: 'tab-1', path: '/a.md', title: 'a' }),
                createFileTabData({ id: 'tab-2', path: '/b.md', title: 'b' }),
            ];
            expect(resolveActiveTabId(tabs, 'tab-2')).toBe('tab-2');
        });

        it('preferredTabId が存在しないID・null・undefined の場合は先頭タブIDへフォールバックすること', () => {
            const tabs = [
                createFileTabData({ id: 'tab-1', path: '/a.md', title: 'a' }),
                createFileTabData({ id: 'tab-2', path: '/b.md', title: 'b' }),
            ];
            expect(resolveActiveTabId(tabs, 'missing-tab')).toBe('tab-1');
            expect(resolveActiveTabId(tabs, null)).toBe('tab-1');
            expect(resolveActiveTabId(tabs, undefined)).toBe('tab-1');
        });

        it('tabs が空配列の場合は preferredTabId があっても null を返すこと', () => {
            expect(resolveActiveTabId([], 'tab-1')).toBeNull();
            expect(resolveActiveTabId([], null)).toBeNull();
        });
    });

    describe('restoreTabs', () => {
        it('通常ファイル・ダッシュボード・特殊仮想タブ（__SEARCH__ / __TASK__）を復元すること', async () => {
            vi.mocked(invoke).mockImplementation(async (cmd, args) => {
                if (cmd === 'read_file_content') {
                    const p = (args as { path: string }).path;
                    return `content of ${p}`;
                }
                if (cmd === 'load_dashboard') {
                    const id = (args as { workspaceId: string }).workspaceId;
                    return `dashboard for ${id}`;
                }
                return undefined;
            });

            const restored = await restoreTabs([
                { id: 't-file', path: '/notes/todo.md', title: 'todo.md', isEditing: true },
                { id: 'dashboard-ws-1', path: '__DASHBOARD__ws-1', title: 'Dashboard: 仕事', isEditing: false },
                { id: 'search-tab', path: '__SEARCH__', title: '検索', isEditing: false },
                { id: 'task-tab', path: '__TASK__', title: 'タスク一覧', isEditing: false },
            ]);

            expect(restored).toHaveLength(4);
            expect(restored[0]).toMatchObject({
                id: 't-file',
                path: '/notes/todo.md',
                title: 'todo.md',
                content: 'content of /notes/todo.md',
                isEditing: true,
                isDashboard: false,
                workspaceId: undefined,
            });
            expect(restored[1]).toMatchObject({
                id: 'dashboard-ws-1',
                path: '__DASHBOARD__ws-1',
                title: 'Dashboard: 仕事',
                content: 'dashboard for ws-1',
                isEditing: false,
                isDashboard: true,
                workspaceId: 'ws-1',
            });
            expect(restored[2]).toMatchObject({
                id: 'search-tab',
                path: '__SEARCH__',
                content: '',
                isDashboard: false,
            });
            expect(restored[3]).toMatchObject({
                id: 'task-tab',
                path: '__TASK__',
                content: '',
                isDashboard: false,
            });
            // 特殊パスに対して read_file_content が呼ばれないこと
            expect(invoke).toHaveBeenCalledTimes(2);
        });

        it('ファイルやダッシュボードの読み込み失敗時もエラーを握りつぶさずログ出力し空文字で復元すること', async () => {
            const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            try {
                vi.mocked(invoke).mockRejectedValue(new Error('IO Error'));

                const restored = await restoreTabs([
                    { id: 't-missing', path: '/notes/missing.md', title: 'missing.md', isEditing: false },
                    { id: 'dashboard-ws-1', path: '__DASHBOARD__ws-1', title: 'Dashboard: 仕事', isEditing: false },
                ]);

                expect(restored).toHaveLength(2);
                expect(restored[0].content).toBe('');
                expect(restored[1].content).toBe('');
                expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
            } finally {
                consoleErrorSpy.mockRestore();
            }
        });
    });

    describe('applyWorkspaceSession', () => {
        it('active_tab_id が restoredTabs に存在しない場合、先頭タブへフォールバックすること', async () => {
            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'read_file_content') return 'body';
                return undefined;
            });

            const ws = createDefaultWorkspace({
                id: 'ws-1',
                name: '仕事',
                search_sort_by: 'name',
                search_sort_order: 'asc',
                saved_tabs: [
                    { id: 'tab-first', path: '/notes/first.md', title: 'first', isEditing: false },
                    { id: 'tab-second', path: '/notes/second.md', title: 'second', isEditing: false },
                ],
                active_tab_id: 'non-existent-tab-id',
            });

            workspacesStore.set([ws]);
            currentWorkspaceIndex.set(0);

            await applyWorkspaceSession(ws);

            expect(get(openTabs).map((t) => t.id)).toEqual(['tab-first', 'tab-second']);
            expect(get(activeTabId)).toBe('tab-first');
            expect(get(searchState).sortKey).toBe('name');
            expect(get(searchState).sortOrder).toBe('asc');
        });

        it('非同期復元中に別ワークスペースへ切り替わった場合、ストアのタブを上書きしないこと', async () => {
            let resolveReadFile!: (value: string) => void;
            const deferredRead = new Promise<string>((resolve) => {
                resolveReadFile = resolve;
            });

            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'read_file_content') return deferredRead;
                return undefined;
            });

            const ws1 = createDefaultWorkspace({
                id: 'ws-1',
                name: '仕事',
                saved_tabs: [{ id: 'ws1-tab', path: '/notes/ws1.md', title: 'ws1', isEditing: false }],
                active_tab_id: 'ws1-tab',
            });
            const ws2 = createDefaultWorkspace({
                id: 'ws-2',
                name: '個人',
            });

            workspacesStore.set([ws1, ws2]);
            currentWorkspaceIndex.set(0);

            const applyPromise = applyWorkspaceSession(ws1);

            // 復元完了前に別ワークスペース(ws-2)へ切り替え、別タブが開かれた状態を模擬
            currentWorkspaceIndex.set(1);
            const ws2Tab = createFileTabData({ id: 'ws2-tab', path: '/notes/ws2.md', title: 'ws2', content: 'ws2 body' });
            openTabs.set([ws2Tab]);
            activeTabId.set('ws2-tab');

            // ws1 の非同期ファイル読み込みが完了
            resolveReadFile('ws1 body');
            await applyPromise;

            // ws-2 側のタブが ws-1 のタブで上書きされていないこと
            expect(get(openTabs)).toEqual([ws2Tab]);
            expect(get(activeTabId)).toBe('ws2-tab');
        });

        it('ws が undefined の場合はタブを空にリセットすること', async () => {
            openTabs.set([createFileTabData({ id: 'old', path: '/old.md', title: 'old' })]);
            activeTabId.set('old');

            await applyWorkspaceSession(undefined);

            expect(get(openTabs)).toEqual([]);
            expect(get(activeTabId)).toBeNull();
        });
    });
});