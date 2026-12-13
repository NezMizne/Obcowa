// 責務: ワークスペースのタブ復元およびセッション状態（タブ・検索ソート）のストア反映
import { invoke } from '@tauri-apps/api/core';
import { get } from 'svelte/store';
import type { SavedTab, Workspace } from '../tauri/generated';
import { workspacesStore, currentWorkspaceIndex, openTabs, activeTabId, searchState, type TabData } from '../stores';
import { isSpecialPath, isDashboardPath, getWorkspaceIdFromDashboardPath } from '../utils/pathUtils';

/**
 * 保存されていたタブ情報を元に、各ファイル/ダッシュボードの内容を読み込んでTabData配列を復元します。
 */
export async function restoreTabs(savedTabs: SavedTab[]): Promise<TabData[]> {
    const restored: TabData[] = [];

    for (const tab of savedTabs) {
        let content = '';
        let isDashboard = false;
        let workspaceId = '';

        if (tab.path) {
            if (isDashboardPath(tab.path)) {
                isDashboard = true;
                workspaceId = getWorkspaceIdFromDashboardPath(tab.path) || '';
                try {
                    content = await invoke('load_dashboard', { workspaceId });
                } catch (e) {
                    console.error('Failed to restore dashboard content:', e);
                }
            } else if (!isSpecialPath(tab.path)) {
                try {
                    content = await invoke('read_file_content', { path: tab.path });
                } catch (e) {
                    console.error(`Failed to read file content: ${tab.path}`, e);
                }
            }
        }

        restored.push({
            id: tab.id,
            path: tab.path || '',
            title: tab.title,
            content,
            isEditing: tab.isEditing ?? false,
            isDirty: false,
            lastModified: 0,
            isDashboard,
            workspaceId,
        });
    }

    return restored;
}

/**
 * 指定ワークスペースのタブ状態と検索ソート設定をグローバルストアへ適用します。
 * 切り替え・削除・同期フォールバック時は既存タブをリセットした上で復元を行います。
 */
export async function applyWorkspaceSession(ws: Workspace | undefined): Promise<void> {
    openTabs.set([]);
    activeTabId.set(null);

    if (!ws) return;

    searchState.update((s) => ({
        ...s,
        sortKey: ws.search_sort_by || 'updated',
        sortOrder: ws.search_sort_order || 'desc',
    }));

    if (ws.saved_tabs && ws.saved_tabs.length > 0) {
        const restoredTabs = await restoreTabs(ws.saved_tabs);
        // 非同期復元中に別のワークスペースへ切り替わった場合は上書きしない
        const activeWs = get(workspacesStore)[get(currentWorkspaceIndex)];
        if (activeWs && activeWs.id !== ws.id) return;

        openTabs.set(restoredTabs);
        activeTabId.set(ws.active_tab_id || (restoredTabs[0] ? restoredTabs[0].id : null));
    }
}
