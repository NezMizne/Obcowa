// 責務: workspaceSession.ts（タブ復元・activeTabId解決・タブ生成ヘルパー・セッション反映）の単体テスト
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { get } from 'svelte/store';
import {
    resolveActiveTabId,
    restoreTabs,
    applyWorkspaceSession,
    normalizeStartupFileMode,
    extractFileNameFromPath,
    isSameStartupFilePath,
    resolveStartupFileTarget,
} from './workspaceSession';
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

    describe('startup_file 純粋関数群', () => {
        it('normalizeStartupFileMode が有効値以外を "none" に正規化すること', () => {
            expect(normalizeStartupFileMode(undefined)).toBe('none');
            expect(normalizeStartupFileMode(null)).toBe('none');
            expect(normalizeStartupFileMode('')).toBe('none');
            expect(normalizeStartupFileMode('unknown')).toBe('none');
            expect(normalizeStartupFileMode('none')).toBe('none');
            expect(normalizeStartupFileMode('dashboard')).toBe('dashboard');
            expect(normalizeStartupFileMode('file')).toBe('file');
        });

        it('extractFileNameFromPath が Windows / POSIX パスからファイル名を抽出すること', () => {
            expect(extractFileNameFromPath('C:\\Vault\\Notes\\Index.md')).toBe('Index.md');
            expect(extractFileNameFromPath('/Users/test/notes/daily.md')).toBe('daily.md');
            expect(extractFileNameFromPath('  /notes/memo.md  ')).toBe('memo.md');
            expect(extractFileNameFromPath('readme.md')).toBe('readme.md');
            expect(extractFileNameFromPath('   ')).toBe('');
        });

        it('isSameStartupFilePath が区切り文字・大文字小文字・前後空白を吸収して判定すること', () => {
            expect(isSameStartupFilePath('C:\\Vault\\Notes\\Index.md', ' c:/vault/notes/index.md ')).toBe(true);
            expect(isSameStartupFilePath('/notes/a.md', '/notes/b.md')).toBe(false);
            expect(isSameStartupFilePath('', '/notes/a.md')).toBe(false);
        });

        it('resolveStartupFileTarget が mode ごとの解決結果を返すこと', () => {
            const dashTab = createDashboardTabData({ workspaceId: 'ws-1', workspaceName: '仕事' });
            const fileTab = createFileTabData({
                id: 'tab-win',
                path: 'C:\\Vault\\Notes\\Target.md',
                title: 'Target.md',
            });

            expect(
                resolveStartupFileTarget(
                    { id: 'ws-1', name: '仕事', startup_file_mode: null, startup_file_path: null },
                    [fileTab]
                )
            ).toEqual({ action: 'none' });

            expect(
                resolveStartupFileTarget(
                    { id: 'ws-1', name: '仕事', startup_file_mode: 'dashboard', startup_file_path: null },
                    [fileTab]
                )
            ).toEqual({ action: 'open-dashboard', workspaceId: 'ws-1', workspaceName: '仕事' });

            expect(
                resolveStartupFileTarget(
                    { id: 'ws-1', name: '仕事', startup_file_mode: 'dashboard', startup_file_path: null },
                    [fileTab, dashTab]
                )
            ).toEqual({ action: 'activate-existing', tabId: 'dashboard-ws-1' });

            expect(
                resolveStartupFileTarget(
                    { id: 'ws-1', name: '仕事', startup_file_mode: 'file', startup_file_path: '   ' },
                    [fileTab]
                )
            ).toEqual({ action: 'invalid-file-path' });

            expect(
                resolveStartupFileTarget(
                    { id: 'ws-1', name: '仕事', startup_file_mode: 'file', startup_file_path: 'c:/vault/notes/target.md' },
                    [fileTab]
                )
            ).toEqual({ action: 'activate-existing', tabId: 'tab-win' });

            expect(
                resolveStartupFileTarget(
                    { id: 'ws-1', name: '仕事', startup_file_mode: 'file', startup_file_path: 'C:\\Vault\\Notes\\New.md' },
                    [fileTab]
                )
            ).toEqual({ action: 'open-file', path: 'C:\\Vault\\Notes\\New.md', title: 'New.md' });
        });
    });

    describe('applyWorkspaceSession (applyStartupFile オプション)', () => {
        it('applyStartupFile が未指定/false の場合は startup_file_mode が設定されていても適用しないこと', async () => {
            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'read_file_content') return 'saved body';
                return undefined;
            });

            const ws = createDefaultWorkspace({
                id: 'ws-1',
                name: '仕事',
                saved_tabs: [{ id: 't1', path: '/notes/a.md', title: 'a.md', isEditing: false }],
                active_tab_id: 't1',
                startup_file_mode: 'dashboard',
            });
            workspacesStore.set([ws]);
            currentWorkspaceIndex.set(0);

            await applyWorkspaceSession(ws);

            expect(get(openTabs).map((t) => t.id)).toEqual(['t1']);
            expect(get(activeTabId)).toBe('t1');
            expect(invoke).not.toHaveBeenCalledWith('load_dashboard', expect.anything());
        });

        it('dashboard モードで既存タブにダッシュボードがない場合、saved_tabs を保持しつつ追加してアクティブにすること', async () => {
            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'read_file_content') return 'saved body';
                if (cmd === 'load_dashboard') return '# Dashboard Body';
                return undefined;
            });

            const ws = createDefaultWorkspace({
                id: 'ws-1',
                name: '仕事',
                saved_tabs: [{ id: 't1', path: '/notes/a.md', title: 'a.md', isEditing: true }],
                active_tab_id: 't1',
                startup_file_mode: 'dashboard',
            });
            workspacesStore.set([ws]);
            currentWorkspaceIndex.set(0);

            await applyWorkspaceSession(ws, { applyStartupFile: true });

            const tabs = get(openTabs);
            expect(tabs).toHaveLength(2);
            expect(tabs[0].id).toBe('t1');
            expect(tabs[1]).toMatchObject({
                id: 'dashboard-ws-1',
                path: '__DASHBOARD__ws-1',
                title: 'Dashboard: 仕事',
                content: '# Dashboard Body',
                isDashboard: true,
                workspaceId: 'ws-1',
                isEditing: false,
                isDirty: false,
            });
            expect(get(activeTabId)).toBe('dashboard-ws-1');
        });

        it('dashboard モードで既にダッシュボードタブが復元されている場合、重複追加せず isEditing: false でアクティブにすること', async () => {
            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'read_file_content') return 'saved body';
                if (cmd === 'load_dashboard') return '# Dashboard Body';
                return undefined;
            });

            const ws = createDefaultWorkspace({
                id: 'ws-1',
                name: '仕事',
                saved_tabs: [
                    { id: 't1', path: '/notes/a.md', title: 'a.md', isEditing: false },
                    { id: 'dashboard-ws-1', path: '__DASHBOARD__ws-1', title: 'Dashboard: 仕事', isEditing: true },
                ],
                active_tab_id: 't1',
                startup_file_mode: 'dashboard',
            });
            workspacesStore.set([ws]);
            currentWorkspaceIndex.set(0);

            await applyWorkspaceSession(ws, { applyStartupFile: true });

            const tabs = get(openTabs);
            expect(tabs).toHaveLength(2);
            expect(tabs[1].isEditing).toBe(false);
            expect(get(activeTabId)).toBe('dashboard-ws-1');
            // restoreTabs での1回のみ load_dashboard が呼ばれること（重複読み込みしない）
            expect(vi.mocked(invoke).mock.calls.filter((c) => c[0] === 'load_dashboard')).toHaveLength(1);
        });

        it('file モードで一致する既存タブがない場合、saved_tabs を保持しつつ新規タブを追加してアクティブにすること', async () => {
            vi.mocked(invoke).mockImplementation(async (cmd, args) => {
                if (cmd === 'read_file_content') {
                    return `content:${(args as { path: string }).path}`;
                }
                return undefined;
            });

            const ws = createDefaultWorkspace({
                id: 'ws-1',
                name: '仕事',
                saved_tabs: [{ id: 't1', path: 'C:\\Vault\\Other.md', title: 'Other.md', isEditing: true }],
                active_tab_id: 't1',
                startup_file_mode: 'file',
                startup_file_path: 'C:\\Vault\\Index.md',
            });
            workspacesStore.set([ws]);
            currentWorkspaceIndex.set(0);

            await applyWorkspaceSession(ws, { applyStartupFile: true });

            const tabs = get(openTabs);
            expect(tabs).toHaveLength(2);
            expect(tabs[0].id).toBe('t1');
            expect(tabs[1]).toMatchObject({
                path: 'C:\\Vault\\Index.md',
                title: 'Index.md',
                content: 'content:C:\\Vault\\Index.md',
                isEditing: false,
                isDirty: false,
                lastModified: 0,
                isDashboard: false,
            });
            expect(get(activeTabId)).toBe(tabs[1].id);
        });

        it('file モードで Windows の区切り文字・大文字小文字揺れで既存タブに一致する場合、重複追加せず isEditing: false でアクティブにすること', async () => {
            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'read_file_content') return 'target body';
                return undefined;
            });

            const ws = createDefaultWorkspace({
                id: 'ws-1',
                name: '仕事',
                saved_tabs: [
                    { id: 't1', path: '/notes/a.md', title: 'a.md', isEditing: false },
                    { id: 't-target', path: 'C:\\Vault\\Notes\\Target.md', title: 'Target.md', isEditing: true },
                ],
                active_tab_id: 't1',
                startup_file_mode: 'file',
                startup_file_path: 'c:/vault/notes/target.md',
            });
            workspacesStore.set([ws]);
            currentWorkspaceIndex.set(0);

            await applyWorkspaceSession(ws, { applyStartupFile: true });

            const tabs = get(openTabs);
            expect(tabs).toHaveLength(2);
            expect(tabs[1].isEditing).toBe(false);
            expect(get(activeTabId)).toBe('t-target');
            // 起動ターゲット用に追加読み込みは行われない（restoreTabs 時の 2 回のみ）
            expect(vi.mocked(invoke).mock.calls.filter((c) => c[0] === 'read_file_content')).toHaveLength(2);
        });

        it('file モードでパスが空または読み込み失敗した場合、エラーログのみ出して通常の復元状態へフォールバックすること', async () => {
            const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            try {
                vi.mocked(invoke).mockImplementation(async (cmd, args) => {
                    if (cmd === 'read_file_content') {
                        const p = (args as { path: string }).path;
                        if (p === '/notes/missing.md') {
                            throw new Error('File not found');
                        }
                        return 'normal body';
                    }
                    return undefined;
                });

                // ケース1: startup_file_path が空
                const wsEmpty = createDefaultWorkspace({
                    id: 'ws-1',
                    name: '仕事',
                    saved_tabs: [{ id: 't1', path: '/notes/a.md', title: 'a.md', isEditing: false }],
                    active_tab_id: 't1',
                    startup_file_mode: 'file',
                    startup_file_path: '   ',
                });
                workspacesStore.set([wsEmpty]);
                currentWorkspaceIndex.set(0);

                await applyWorkspaceSession(wsEmpty, { applyStartupFile: true });
                expect(get(openTabs).map((t) => t.id)).toEqual(['t1']);
                expect(get(activeTabId)).toBe('t1');

                // ケース2: 存在しないファイルで read_file_content が失敗
                const wsMissing = createDefaultWorkspace({
                    id: 'ws-1',
                    name: '仕事',
                    saved_tabs: [{ id: 't1', path: '/notes/a.md', title: 'a.md', isEditing: false }],
                    active_tab_id: 't1',
                    startup_file_mode: 'file',
                    startup_file_path: '/notes/missing.md',
                });
                workspacesStore.set([wsMissing]);

                await applyWorkspaceSession(wsMissing, { applyStartupFile: true });
                expect(get(openTabs).map((t) => t.id)).toEqual(['t1']);
                expect(get(activeTabId)).toBe('t1');
                expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
            } finally {
                consoleErrorSpy.mockRestore();
            }
        });

        it('dashboard モードで load_dashboard が失敗した場合もエラーログを出して通常復元へフォールバックすること', async () => {
            const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            try {
                vi.mocked(invoke).mockImplementation(async (cmd) => {
                    if (cmd === 'read_file_content') return 'normal body';
                    if (cmd === 'load_dashboard') throw new Error('Dashboard IO error');
                    return undefined;
                });

                const ws = createDefaultWorkspace({
                    id: 'ws-1',
                    name: '仕事',
                    saved_tabs: [{ id: 't1', path: '/notes/a.md', title: 'a.md', isEditing: false }],
                    active_tab_id: 't1',
                    startup_file_mode: 'dashboard',
                });
                workspacesStore.set([ws]);
                currentWorkspaceIndex.set(0);

                await applyWorkspaceSession(ws, { applyStartupFile: true });

                expect(get(openTabs).map((t) => t.id)).toEqual(['t1']);
                expect(get(activeTabId)).toBe('t1');
                expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
            } finally {
                consoleErrorSpy.mockRestore();
            }
        });

        it('saved_tabs が空でも applyStartupFile: true なら起動時ファイルが開かれること', async () => {
            vi.mocked(invoke).mockImplementation(async (cmd) => {
                if (cmd === 'read_file_content') return 'start body';
                return undefined;
            });

            const ws = createDefaultWorkspace({
                id: 'ws-1',
                name: '仕事',
                saved_tabs: [],
                active_tab_id: null,
                startup_file_mode: 'file',
                startup_file_path: '/notes/start.md',
            });
            workspacesStore.set([ws]);
            currentWorkspaceIndex.set(0);

            await applyWorkspaceSession(ws, { applyStartupFile: true });

            const tabs = get(openTabs);
            expect(tabs).toHaveLength(1);
            expect(tabs[0].path).toBe('/notes/start.md');
            expect(get(activeTabId)).toBe(tabs[0].id);
        });
    });
});