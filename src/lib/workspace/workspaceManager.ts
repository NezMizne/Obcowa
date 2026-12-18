// 責務: ワークスペースデータの生成・削除・永続化（他ウィンドウとの競合マージと保存の直列化・同期）
import { get } from 'svelte/store';
import { invoke } from '@tauri-apps/api/core';
import type { UnlistenFn } from '@tauri-apps/api/event';
import type { VirtualNode, Workspace } from '../tauri/generated';
import { APP_EVENTS, emitAppEvent, listenAppEvent } from '../tauri/events';
import { workspacesStore, currentWorkspaceIndex } from '../stores';
import { handleWorkspaceDeletedFromStartupSettings, setLastWorkspaceId } from '../settings/startupSettings';
import type { NodeLike, TreeVirtualNode } from './workspaceContext';
import { applyWorkspaceSession } from './workspaceSession';

/**
 * Workspace 型の必須フィールドを補完したデフォルトオブジェクトを生成します。
 */
export function createDefaultWorkspace(
    overrides: Partial<Workspace> & Pick<Workspace, 'id' | 'name'>
): Workspace {
    return {
        category: 'Active',
        nodes: [],
        links: [],
        pinned: [],
        linked_libraries: [],
        is_flat: false,
        open_in_new_tab: false,
        saved_tabs: [],
        active_tab_id: null,
        editor_font: 'sans-serif',
        category_order: [],
        sort_by: 'name',
        sort_order: 'asc',
        search_sort_by: 'updated',
        search_sort_order: 'desc',
        task_exclude_paths: null,
        task_exclude_headings: null,
        image_folders: null,
        show_properties: null,
        startup_file_mode: null,
        startup_file_path: null,
        ...overrides,
    };
}

// 保存処理を直列化するためのPromiseキュー
let saveQueue: Promise<void> = Promise.resolve();

/**
 * 現在のワークスペースの状態を安全に保存します。
 * 連続で呼び出されてもキューに入れられ、マージ処理を行いながら順番に保存されます。
 * @param forceOverwrite - trueの場合、マージせずに現在のローカル状態を全て強制上書きします。
 */
export function requestSaveWorkspaces(forceOverwrite = false): Promise<void> {
    saveQueue = saveQueue.then(async () => {
        try {
            // 保存実行時の最新のStore状態を取得
            const workspaces = get(workspacesStore);
            const currentIndex = get(currentWorkspaceIndex);

            if (forceOverwrite) {
                await invoke('save_workspaces', { workspaces });
                await emitAppEvent(APP_EVENTS.WORKSPACES_UPDATED);
                return;
            }

            // 最新の保存データを読み込み（他ウィンドウや別処理での変更を拾う）
            const latestWorkspaces = await invoke<Workspace[]>('load_workspaces');
            
            const currentWs = workspaces[currentIndex];

            if (!currentWs) {
                await invoke('save_workspaces', { workspaces });
                await emitAppEvent(APP_EVENTS.WORKSPACES_UPDATED);
                return;
            }

            // 💥 IDを基準にして、現在開いているワークスペースのみを安全にマージ
            const targetIndex = latestWorkspaces.findIndex((w) => w.id === currentWs.id);
            if (targetIndex !== -1) {
                latestWorkspaces[targetIndex] = currentWs;
                await invoke('save_workspaces', { workspaces: latestWorkspaces });
            } else {
               // ディスク側に見当たらない場合は末尾に追加
                latestWorkspaces.push(currentWs);
                await invoke('save_workspaces', { workspaces: latestWorkspaces });
            }
            // 他の全ウィンドウに変更を通知
            await emitAppEvent(APP_EVENTS.WORKSPACES_UPDATED);
        } catch (e) {
            console.error('Workspace save failed, falling back to force overwrite:', e);
            // エラー時はフェールセーフとして強制保存（データの完全喪失を防ぐ）
            const workspaces = get(workspacesStore);
            await invoke('save_workspaces', { workspaces });
            await emitAppEvent(APP_EVENTS.WORKSPACES_UPDATED).catch(() => {});
        }
    }).catch(e => {
        console.error('Error in save queue:', e);
    });

    return saveQueue;
}

export interface WorkspaceCreationResult {
    nextWorkspaces: Workspace[];
    newWorkspace: Workspace;
    nextCurrentIndex: number;
}

/**
 * 新規ワークスペース追加後の配列と遷移先インデックスを計算する純粋関数。
 * 空白のみの名前は無効として null を返します。
 */
export function computeWorkspaceCreation(
    workspaces: Workspace[],
    name: string,
    id: string = Date.now().toString()
): WorkspaceCreationResult | null {
    const trimmedName = name.trim();
    if (!trimmedName) return null;

    const newWorkspace = createDefaultWorkspace({
        id,
        name: trimmedName,
        category: 'Active',
    });
    const nextWorkspaces = [...workspaces, newWorkspace];

    return {
        nextWorkspaces,
        newWorkspace,
        nextCurrentIndex: nextWorkspaces.length - 1,
    };
}

/**
 * ワークスペース一覧からフォールバック先となる最初の Active ワークスペースのインデックスを返します。
 */
export function resolveFallbackWorkspaceIndex(workspaces: Workspace[]): number {
    if (workspaces.length === 0) return 0;
    const firstActiveIndex = workspaces.findIndex((w) => w.category === 'Active');
    return firstActiveIndex !== -1 ? firstActiveIndex : 0;
}

export type WorkspaceDeletionResult =
    | {
          canDelete: false;
          reason: 'out-of-bounds' | 'last-active';
      }
    | {
          canDelete: true;
          nextWorkspaces: Workspace[];
          deletedWorkspace: Workspace;
          nextCurrentIndex: number;
          isCurrentDeleted: boolean;
          fallbackActiveWorkspaceId: string | null;
      };

/**
 * ワークスペース削除後の配列・表示インデックス・タブ切替要否を計算する純粋関数。
 * 最後の Active ワークスペースは削除不可としてガードします。
 */
export function computeWorkspaceDeletion(
    workspaces: Workspace[],
    deletedIndex: number,
    currentIndex: number
): WorkspaceDeletionResult {
    if (deletedIndex < 0 || deletedIndex >= workspaces.length) {
        return { canDelete: false, reason: 'out-of-bounds' };
    }

    const targetWs = workspaces[deletedIndex];
    const activeCount = workspaces.filter((w) => w.category === 'Active').length;
    if (targetWs.category === 'Active' && activeCount <= 1) {
        return { canDelete: false, reason: 'last-active' };
    }

    const nextWorkspaces = workspaces.filter((_, index) => index !== deletedIndex);
    const isCurrentDeleted = deletedIndex === currentIndex;

    let nextCurrentIndex: number;
    if (isCurrentDeleted) {
        nextCurrentIndex = resolveFallbackWorkspaceIndex(nextWorkspaces);
    } else if (deletedIndex < currentIndex) {
        nextCurrentIndex = currentIndex - 1;
    } else {
        nextCurrentIndex = currentIndex;
    }

    if (nextWorkspaces.length === 0) {
        nextCurrentIndex = 0;
    } else if (nextCurrentIndex < 0 || nextCurrentIndex >= nextWorkspaces.length) {
        nextCurrentIndex = resolveFallbackWorkspaceIndex(nextWorkspaces);
    }

    const currentAfter = nextWorkspaces[nextCurrentIndex];
    const fallbackActive =
        currentAfter && currentAfter.category === 'Active'
            ? currentAfter
            : nextWorkspaces.find((w) => w.category === 'Active');

    return {
        canDelete: true,
        nextWorkspaces,
        deletedWorkspace: targetWs,
        nextCurrentIndex,
        isCurrentDeleted,
        fallbackActiveWorkspaceId: fallbackActive?.id ?? null,
    };
}

/**
 * 新しいワークスペースを作成して切り替え、タブ状態・起動設定を更新し永続化します。
 */
export async function createWorkspace(name: string): Promise<Workspace | null> {
    const result = computeWorkspaceCreation(get(workspacesStore), name);
    if (!result) return null;

    workspacesStore.set(result.nextWorkspaces);
    currentWorkspaceIndex.set(result.nextCurrentIndex);
    await applyWorkspaceSession(result.newWorkspace);
    setLastWorkspaceId(result.newWorkspace.id);
    await requestSaveWorkspaces(true);

    return result.newWorkspace;
}

/**
 * 指定インデックスのワークスペースを削除し、インデックス補正・タブ復元・起動設定整合・永続化を行います。
 */
export async function deleteWorkspace(targetIndex: number): Promise<boolean> {
    const result = computeWorkspaceDeletion(
        get(workspacesStore),
        targetIndex,
        get(currentWorkspaceIndex)
    );
    if (!result.canDelete) return false;

    workspacesStore.set(result.nextWorkspaces);
    currentWorkspaceIndex.set(result.nextCurrentIndex);

    if (result.isCurrentDeleted) {
        const nextWs = result.nextWorkspaces[result.nextCurrentIndex];
        await applyWorkspaceSession(nextWs);
        if (nextWs && nextWs.category === 'Active') {
            setLastWorkspaceId(nextWs.id);
        }
    }

    handleWorkspaceDeletedFromStartupSettings(
        result.deletedWorkspace.id,
        result.fallbackActiveWorkspaceId
    );

    await requestSaveWorkspaces(true);
    return true;
}

/**
 * 最新ワークスペース一覧を受け取ってストアと表示インデックスを同期します。
 * 他ウィンドウから表示中のワークスペースが削除された場合は先頭の Active へフォールバックし、タブを復元します。
 */
export async function syncWorkspacesFromLatest(latestWorkspaces: Workspace[]): Promise<void> {
    const currentList = get(workspacesStore);
    const currentIndex = get(currentWorkspaceIndex);
    const currentWs = currentList[currentIndex];

    // グローバルStoreを最新データに置き換え
    workspacesStore.set(latestWorkspaces);

    if (!currentWs) {
        const fallbackIndex = resolveFallbackWorkspaceIndex(latestWorkspaces);
        currentWorkspaceIndex.set(fallbackIndex);
        await applyWorkspaceSession(latestWorkspaces[fallbackIndex]);
        return;
    }

    // 他ウィンドウでの追加/削除でインデックスがズレても、今開いているワークスペースを見失わないよう補正
    const newIndex = latestWorkspaces.findIndex((w) => w.id === currentWs.id);
    if (newIndex !== -1) {
        currentWorkspaceIndex.set(newIndex);
        return;
    }

    // 表示中ワークスペースが他ウィンドウから削除された場合のフォールバック
    const fallbackIndex = resolveFallbackWorkspaceIndex(latestWorkspaces);
    currentWorkspaceIndex.set(fallbackIndex);
    await applyWorkspaceSession(latestWorkspaces[fallbackIndex]);
}

/**
 * ウィンドウ間でのワークスペース更新通知リスナーを初期化します。
 */
export async function initWorkspaceSyncListener(): Promise<UnlistenFn> {
    return listenAppEvent(APP_EVENTS.WORKSPACES_UPDATED, async () => {
        try {
            const latestWorkspaces = await invoke<Workspace[]>('load_workspaces');
            await syncWorkspacesFromLatest(latestWorkspaces);
        } catch (e) {
            console.error('Failed to sync workspaces from event:', e);
        }
    });
}


 // --- ワークスペース・ツリー操作のビジネスロジック ---

 export function getNodePath(node: NodeLike): string {
   return (node.type === 'Folder' ? node.original_path : node.path) || '';
 }

 export async function removeNodeFromWorkspace(targetNode: TreeVirtualNode, ownerId: string): Promise<void> {
   workspacesStore.update(wsList => {
     const wsIndex = wsList.findIndex(w => w.id === ownerId);
     if (wsIndex === -1) return wsList;

     function filterOutNode(nodes: VirtualNode[]): VirtualNode[] {
       return nodes.filter(n => n !== targetNode).map(n => {
         if (n.type === 'Folder' && n.children) {
           n.children = filterOutNode(n.children);
         }
         return n;
       });
     }
     wsList[wsIndex].nodes = filterOutNode(wsList[wsIndex].nodes);
     return wsList;
   });
   await requestSaveWorkspaces(true);
 }

 export function pinNodeToWorkspace(targetNode: NodeLike): void {
   const path = getNodePath(targetNode);
   workspacesStore.update(wsList => {
     const ws = wsList[get(currentWorkspaceIndex)];
     if (!ws) return wsList;
     if (!ws.pinned) ws.pinned = [];
     if (!ws.pinned.find((p) => p.path === path)) {
       ws.pinned.push({ item_type: targetNode.type, name: targetNode.name, path });
     }
     return wsList;
   });
   requestSaveWorkspaces(true);
 }

 export function unpinNodeFromWorkspace(path: string): void {
   workspacesStore.update(wsList => {
     const ws = wsList[get(currentWorkspaceIndex)];
     if (ws && ws.pinned) {
       ws.pinned = ws.pinned.filter((p) => p.path !== path);
     }
     return wsList;
   });
   requestSaveWorkspaces(true);
 }

 export function isNodePinned(targetNode: NodeLike): boolean {
   const ws = get(workspacesStore)[get(currentWorkspaceIndex)];
   if (!ws || !ws.pinned) return false;
   return ws.pinned.some((p) => p.path === getNodePath(targetNode));
 }

 export function getWorkspaceClickBehavior(): boolean {
   return get(workspacesStore)[get(currentWorkspaceIndex)]?.open_in_new_tab || false;
 }

 export function getWorkspaceGlobalSort(): { by: string; order: string } {
   const ws = get(workspacesStore)[get(currentWorkspaceIndex)];
   return {
     by: ws?.sort_by || 'name',
     order: ws?.sort_order || 'asc'
   };
 }

 export function setWorkspaceNodeSort(node: TreeVirtualNode, by: string, order: string): void {
   workspacesStore.update(wsList => {
     if (node.type === 'Folder') {
       node.sort_by = by;
       node.sort_order = order;
     }
     return wsList;
   });
   requestSaveWorkspaces(true);
 }

/**
 * ノードにカテゴリを設定します。
 * ルート階層に存在しない下層ノードの場合は、自動的にルートへ複製（ショートカット追加）します。
 */
export function setWorkspaceNodeCategory(targetNode: TreeVirtualNode, newCategory: string) {
  workspacesStore.update(wsList => {
    const currentIndex = get(currentWorkspaceIndex);
    const ws = wsList[currentIndex];
    if (!ws) return wsList;

    const targetPath = getNodePath(targetNode);

    // ルートにすでに同じパスのノードがあるか探す
    const existingRootNode = ws.nodes.find((n) => getNodePath(n) === targetPath);

    if (existingRootNode) {
      // ルートに存在する場合はカテゴリを上書き
      existingRootNode.category = newCategory;
    } else {
      // 下層にある場合は、ルートに複製して追加
      // structuredClone を使って安全にディープコピー
      const newNode = structuredClone(targetNode);
      newNode.category = newCategory;
      ws.nodes.push(newNode);
    }
    return wsList;
  });
  requestSaveWorkspaces();
}