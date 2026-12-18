# 起動時に最初に開くファイル設定機能 設計ドキュメント

## 1. 目的と概要
ワークスペースごとに、アプリ起動時に最初に開くファイルをユーザーが設定できるようにする。
選択肢は以下の 3 通り：
1. **デフォルト（指定なし）** (`"none"` / `null` / `undefined`): 前回開いていたタブ（`saved_tabs`）をそのまま復元する。
2. **Obcowaのダッシュボード** (`"dashboard"`): 前回開いていたタブを復元した上で、対象ワークスペースのダッシュボードを開いてアクティブにする。
3. **指定したファイル** (`"file"`): 前回開いていたタブを復元した上で、指定されたパスのファイルを開いてアクティブにする。

---

## 2. データモデル（永続化方式）
- **保存先**: `src-tauri/src/models.rs` の `Workspace` 構造体（`workspaces.json` にワークスペース単位で保存）
  - `#[serde(default)] pub startup_file_mode: Option<String>`（`"none" | "dashboard" | "file"`、未設定時は `"none"` 扱い）
  - `#[serde(default)] pub startup_file_path: Option<String>`
- **採用理由**:
  - ワークスペースごとに異なるファイルやダッシュボードを設定するため、アプリ全体設定（`localStorage`）ではなく `Workspace` モデルに保持する。
  - `#[serde(default)]` により旧形式の `workspaces.json` からの読み込み時も後方互換性を維持する。

---

## 3. 起動時ファイル解決ロジック（非破壊・重複防止・フォールバック）
`src/lib/workspace/workspaceSession.ts` の `applyWorkspaceSession(ws, options)` にて処理する。
- **適用スコープ**: `workspaceInit.ts` の `initializeWorkspaceSession()` から呼び出す場合のみ `{ applyStartupFile: true }` を指定する。ワークスペース新規作成・削除・他ウィンドウ同期フォールバック時は適用しない。
- **非破壊復元**: `saved_tabs` は消さずにすべて復元した上で、指定ターゲットを追加または既存タブから選択して `activeTabId` に設定する。
- **重複タブ防止**:
  - `'dashboard'`: すでに `path === "__DASHBOARD__" + ws.id` または `id === "dashboard-" + ws.id` のタブが復元されていれば新規追加せず、そのタブをアクティブ（`isEditing: false`）にする。
  - `'file'`: `isSameStartupFilePath`（Windows の `\` / `/` や大文字小文字の揺れを吸収）で既存復元タブに一致するものがあれば新規追加せず、そのタブをアクティブ（`isEditing: false`）にする。
- **安全なフォールバック**:
  - `'file'` でパスが空の場合、または `read_file_content` / `load_dashboard` に失敗した場合は `console.error` でログを出力し、通常の復元状態（`saved_tabs` と `active_tab_id`）へ安全にフォールバックして起動を妨げない。

---

## 4. 設定画面 UI
- `src/components/Settings/SettingsModal.svelte` の「一般」タブに「起動時に開くファイル (現在のワークスペース)」セクションを配置。
- ラジオボタンで 3 モードを切り替え、`'file'` 以外を選択中はファイルパス表示・選択ボタン・クリアボタンを `disabled` とする。
- 更新時は `workspacesStore.update()` と `requestSaveWorkspaces()` を使用する。
