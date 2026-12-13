# 起動時ワークスペース設定機能 設計ドキュメント

## 1. 目的と概要
アプリ起動時に最初に開くワークスペースをユーザーが選択できるようにする。
- **最後に開いたワークスペースを開く**（デフォルト）
- **指定したワークスペースを固定で開く**

このアプリは「1ウィンドウ = 1ワークスペース」で複数ウィンドウを同時に開ける設計のため、マルチウィンドウ操作やワークスペースの追加・削除・並び替えを行っても整合性が崩れない仕様としている。

---

## 2. 永続化方式（設計判断）
- **保存先**: ブラウザ標準の `localStorage`（`src/lib/settings/storageKeys.ts` の `STORAGE_KEYS` でキー一元管理）
  - `STARTUP_MODE` (`'last' | 'fixed'`)
  - `STARTUP_WORKSPACE_ID`（固定対象とする `Workspace.id`）
  - `LAST_WORKSPACE_ID`（最後に開いた `Workspace.id`）
- **採用理由**:
  - テーマ・スタイル・登録タグなどのアプリ全体設定と管理方式を統一できる。
  - `workspaces.json`（Rust 側の `Workspace` モデル）は各ワークスペース固有データの保持に責務を限定できるため、IPC や生成型の変更が不要。
  - 起動直後に同期的かつ高速に読み出せる。
- **識別子に `Workspace.id` を使う理由**:
  - ワークスペースの削除や並び順変更によってインデックス番号がズレても、設定が別ワークスペースにすり替わるのを防ぐため。
- **トレードオフ**:
  - `workspaces.json` のみを別環境へ移行した場合、起動設定は引き継がれない（テーマ等と同様）。

---

## 3. 起動時の初期ワークスペース決定ロジックと優先順位
`src/lib/workspace/workspaceInit.ts` の純粋関数 `resolveInitialWorkspaceIndex` にて、以下の優先順位で初期インデックスを決定する。

1. **URL パラメータ `?wsId=<id>`（最優先）**
   - サイドバーのワークスペース切り替えから別ウィンドウ（`/?wsId=${encodeURIComponent(selectedWs.id)}`）を開く際の指定を最優先する。
   - **ガード条件**: 空文字でなく、`workspaces` 内に一致する `category === 'Active'` のワークスペースが存在する場合のみ採用。見つからない場合は無視して次のルールへフォールバックする。
2. **起動設定による `Workspace.id` 解決（`category === 'Active'` のみ対象）**
   - `startupMode === 'fixed'`: `STARTUP_WORKSPACE_ID` に一致する `Active` なワークスペース。
   - `startupMode === 'last'`: `LAST_WORKSPACE_ID` に一致する `Active` なワークスペース。
3. **フォールバック**
   - 上記で見つからない場合は、**最初の `category === 'Active'` なワークスペース**を開く。
   - それも存在しない場合はインデックス `0` を返す。

### 設計判断: 固定対象が削除/無効だった場合の挙動
- `'fixed'` モード時に固定先ワークスペースが見つからなかった場合、`LAST_WORKSPACE_ID` は経由せず**直接「最初の `Active`」へフォールバックする**（モードの意図を明確に保ち、予期しないワークスペースが開くのを防ぐため）。

---

## 4. 「最後に開いたワークスペースID」の更新タイミング
以下の **4つのタイミング** で `LAST_WORKSPACE_ID` を更新する（対象は `category === 'Active'` なワークスペースのみ）。

1. **起動時セッション初期化（`workspaceInit.ts`）**
   - `?wsId=` 指定の別ウィンドウ起動も含め、セッション開始で確定したワークスペースを記録する。
2. **別ウィンドウでのワークスペース切り替え時（`SidebarFooter.svelte`）**
   - `changeWorkspace()` で別ウィンドウを生成するタイミングで、新ウィンドウの初期化完了を待たずに記録する。
3. **新規ワークスペース作成時（`workspaceManager.ts` / `WorkspaceManager.svelte`）**
   - `createWorkspace()` は別ウィンドウを開かず同一ウィンドウのインデックスを書き換えるため、作成・切替時に即記録する。
4. **ウィンドウがフォーカスを得たとき（`+page.svelte`）**
   - `<svelte:window on:focus={...} />`（初期化完了後 `isInitialized === true` のみ有効）で記録する。
   - **理由**: 複数ウィンドウを並べて作業し、最後にアクティブにしていたワークスペースのウィンドウでアプリを終了した際、次回起動時にそのワークスペースが開くようにするため。

---

## 5. ワークスペース削除時の整合性処理
`workspaceManager.ts` の `deleteWorkspace()`（`WorkspaceManager.svelte` の `deleteEditingList()` から呼び出し）でワークスペースを削除した際、`startupSettings.ts` の `handleWorkspaceDeletedFromStartupSettings()` により以下を行う。

- **固定対象（`STARTUP_WORKSPACE_ID`）が削除された場合**:
  - `STARTUP_WORKSPACE_ID` をクリアし、`STARTUP_MODE` を `'last'` へ戻す。
- **最後に開いた対象（`LAST_WORKSPACE_ID`）が削除された場合**:
  - 削除後に残っている現在の `Active` ワークスペース（なければ先頭の `Active`、それすら無ければ `null`）の ID に更新する。

---

## 6. 設定画面 UI の仕様と今後の拡張メモ
- **UI 場所（`src/components/Settings/SettingsModal.svelte`）**:
  - 「一般設定」タブの先頭に「起動時に開くワークスペース (アプリ全体)」セクションとして配置。
  - ラジオボタン（「最後に開いたワークスペースを開く」/「指定したワークスペースを固定で開く」）＋ `Active` ワークスペース一覧の `<select>`。
  - `'last'` 選択時はレイアウトのガタつきを抑えるため `<select>` を `disabled` 表示とする。
  - `'fixed'` に切り替えた際、固定対象が未選択または無効値の場合は、現在開いているワークスペース（なければ先頭の `Active`）を自動選択して即保存する。
- **今後の拡張方針**:
  - 現状「一般設定」タブ内にワークスペース固有設定（画像フォルダ等）とアプリ全体設定（起動設定・タグ管理）が同居している。将来「アプリ設定」と「ワークスペース設定」にタブを分割する際は、この起動設定セクションごとアプリ全体タブ側へ移設すればよい（設定データは既に `localStorage` に分離済み）。

---

## 7. 関連モジュール・テスト
- 設定読み書き・削除整合性: `src/lib/settings/startupSettings.ts` / `src/lib/settings/startupSettings.test.ts`
- 初期インデックス決定・セッション初期化: `src/lib/workspace/workspaceInit.ts` / `src/lib/workspace/workspaceInit.test.ts`
- 設定 UI / 連動箇所: `SettingsModal.svelte`、`SidebarFooter.svelte`、`WorkspaceManager.svelte`、`+page.svelte`
