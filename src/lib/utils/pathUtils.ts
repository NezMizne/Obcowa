// アプリ内の特殊なパス（仮想タブ）の判定およびパス正規化ヘルパーを共通化する

const DASHBOARD_PATH_PREFIX = '__DASHBOARD__';
const DASHBOARD_TAB_ID_PREFIX = 'dashboard-';

/**
 * 通常のファイルではなく、アプリの特殊な仮想タブ（検索、タスク、ダッシュボード等）かどうかを判定する
 */
export function isSpecialPath(path: string | undefined | null): boolean {
    if (!path) return false; // パスなし（新規作成の未保存ファイル）は特殊タブではない

    return path === '__SEARCH__' ||
           path === '__TASK__' ||
           path.startsWith(DASHBOARD_PATH_PREFIX);
}

/**
 * ダッシュボードのパスかどうかを判定する
 */
export function isDashboardPath(path: string | undefined | null): boolean {
    if (!path) return false;
    return path.startsWith(DASHBOARD_PATH_PREFIX);
}

/**
 * ダッシュボードのパスからワークスペースIDを抽出する
 */
export function getWorkspaceIdFromDashboardPath(path: string | undefined | null): string | null {
    if (!path || !path.startsWith(DASHBOARD_PATH_PREFIX)) return null;
    return path.slice(DASHBOARD_PATH_PREFIX.length);
}

/**
 * ワークスペースIDからダッシュボード用の仮想パスを組み立てる
 */
export function buildDashboardPath(workspaceId: string): string {
    return `${DASHBOARD_PATH_PREFIX}${workspaceId}`;
}

/**
 * ワークスペースIDからダッシュボード用のタブIDを組み立てる
 */
export function buildDashboardTabId(workspaceId: string): string {
    return `${DASHBOARD_TAB_ID_PREFIX}${workspaceId}`;
}

/**
 * パスの表記ゆれ（バックスラッシュ→スラッシュ統一、連続/末尾スラッシュ除去、小文字化）を正規化する
 */
export function normalizePath(path: string | undefined | null): string {
    if (!path) return '';
    const replaced = path.replace(/\\/g, '/');
    // 先頭の UNC プレフィックス（//server/share 形式）のみ保持し、それ以外の連続スラッシュは1つに圧縮する
    const uncPrefix = /^\/\/(?!\/)/.test(replaced) ? '//' : '';
    const body = uncPrefix ? replaced.slice(2) : replaced;
    return (uncPrefix + body.replace(/\/+/g, '/')).replace(/\/+$/, '').toLowerCase();
}

/**
 * 2つのパスが正規化後に同一であるかを判定する（いずれかが空・未定義なら false）
 */
export function isSamePath(a: string | undefined | null, b: string | undefined | null): boolean {
    const normA = normalizePath(a);
    const normB = normalizePath(b);
    if (!normA || !normB) return false;
    return normA === normB;
}