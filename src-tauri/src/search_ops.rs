// 画面上の仮想ツリー（VirtualNode）を対象とした高速ファイル検索コマンドおよび関連処理

use std::fs;
use std::path::Path;
use std::collections::{HashMap, HashSet};
use serde::Serialize;

// 検索結果用の構造体
#[derive(Debug, Serialize, Clone)]
pub struct SearchResultItem {
    pub path: String,
    pub name: String,
    pub snippet: String,
    pub created_at: u64,
    pub updated_at: u64,
}

// パスの表記ゆれ（区切り文字・連続/末尾スラッシュ・Windowsの大文字小文字）を吸収した比較用キーを生成する
fn normalize_path_key(path: &str) -> String {
    let replaced = path.replace('\\', "/");
    let has_unc_prefix = replaced.starts_with("//") && !replaced.starts_with("///");
    let body = if has_unc_prefix { &replaced[2..] } else { &replaced };

    let mut collapsed = String::with_capacity(replaced.len());
    if has_unc_prefix {
        collapsed.push_str("//");
    }
    let mut prev_slash = false;
    for ch in body.chars() {
        if ch == '/' {
            if !prev_slash {
                collapsed.push('/');
                prev_slash = true;
            }
        } else {
            collapsed.push(ch);
            prev_slash = false;
        }
    }

    let trimmed = collapsed.trim_end_matches('/');
    if cfg!(windows) {
        trimmed.to_lowercase()
    } else {
        trimmed.to_string()
    }
}

fn search_files_sync(
    file_paths: Vec<String>,
    search_by_filename: bool,
    query: &str,
) -> Vec<SearchResultItem> {
    if query.trim().is_empty() {
        return Vec::new();
    }

    let query_lower = query.to_lowercase();
    let mut results = Vec::new();
    let mut seen_paths = HashSet::new();

    for path in file_paths {
        let norm_key = normalize_path_key(&path);
        if norm_key.is_empty() || !seen_paths.insert(norm_key) {
            continue;
        }

        let metadata = fs::metadata(&path).ok();
        let created_at = metadata.as_ref().and_then(|m| m.created().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
        let updated_at = metadata.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);

        let file_name = Path::new(&path).file_name().unwrap_or_default().to_string_lossy().to_string();

        if search_by_filename {
            if file_name.to_lowercase().contains(&query_lower) {
                results.push(SearchResultItem { path, name: file_name, snippet: "(ファイル名に一致)".to_string(), created_at, updated_at });
            }
        } else if let Ok(content) = fs::read_to_string(&path) {
            let mut in_frontmatter = false;
            let is_tag_query = query_lower.starts_with('#');
            let query_no_hash = if is_tag_query { &query_lower[1..] } else { &query_lower };

            for (i, line) in content.lines().enumerate() {
                let line_lower = line.to_lowercase();
                if i == 0 && line.trim() == "---" { in_frontmatter = true; }
                else if in_frontmatter && i > 0 && line.trim() == "---" { in_frontmatter = false; }

                let matched = line_lower.contains(&query_lower) || (is_tag_query && in_frontmatter && line_lower.contains(query_no_hash));
                if matched {
                    let trimmed = line.trim();
                    let snippet = if trimmed.chars().count() > 100 { format!("{}...", trimmed.chars().take(100).collect::<String>()) } else { trimmed.to_string() };
                    results.push(SearchResultItem { path, name: file_name, snippet, created_at, updated_at });
                    break;
                }
            }
        }
    }

    results
}

// バックエンドでの高速な検索処理
#[tauri::command]
pub async fn search_files(
    file_paths: Vec<String>,
    search_by_filename: bool,
    query: String,
) -> Result<Vec<SearchResultItem>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }

    // 重いファイルIOとパース処理をバックグラウンドスレッドに逃がし、フリーズを防止する
    tauri::async_runtime::spawn_blocking(move || {
        Ok(search_files_sync(file_paths, search_by_filename, &query))
    }).await.unwrap_or_else(|_| Err("Search task panicked".to_string()))
}

// ▼ 以下、タグ抽出用の新規追加処理

fn get_workspace_tags_sync(file_paths: Vec<String>) -> HashMap<String, u32> {
    let mut tag_counts: HashMap<String, u32> = HashMap::new();
    let mut seen_paths = HashSet::new();

    for path in file_paths {
        let norm_key = normalize_path_key(&path);
        if norm_key.is_empty() || !seen_paths.insert(norm_key) {
            continue;
        }

        if let Ok(content) = fs::read_to_string(&path) {
            let tags = extract_tags_from_content(&content);
            for tag in tags {
                *tag_counts.entry(tag).or_insert(0) += 1;
            }
        }
    }

    tag_counts
}

#[tauri::command]
pub async fn get_workspace_tags(file_paths: Vec<String>) -> Result<HashMap<String, u32>, String> {
    // 重い処理をバックグラウンドへ
    tauri::async_runtime::spawn_blocking(move || {
        Ok(get_workspace_tags_sync(file_paths))
    }).await.unwrap_or_else(|_| Err("Tag extraction task panicked".to_string()))
}

/// 文字列からフロントマター内のタグと、本文中の #タグ を抽出する
fn extract_tags_from_content(content: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let mut in_frontmatter = false;
    let mut in_tags_section = false;
    let mut in_code_block = false; // コードブロック状態を追跡

    for (i, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        
        // フロントマターの境界判定
        if i == 0 && trimmed == "---" {
            in_frontmatter = true;
            continue;
        } else if in_frontmatter && i > 0 && trimmed == "---" {
            in_frontmatter = false;
            in_tags_section = false;
            continue;
        }

        if in_frontmatter {
            let lower = trimmed.to_lowercase();
            if lower.starts_with("tags:") || lower.starts_with("tag:") {
                in_tags_section = true;
                // インライン配列 (tags: [a, b]) の処理
                if let (Some(start), Some(end)) = (trimmed.find('['), trimmed.find(']')) {
                    let inner = &trimmed[start + 1..end];
                    for t in inner.split(',') {
                        let clean = t.trim().trim_matches(|c| c == '\'' || c == '"' || c == '#');
                        if !clean.is_empty() { tags.push(clean.to_lowercase()); }
                    }
                } else {
                    // カンマ区切り (tags: a, b) の処理
                    let parts: Vec<&str> = trimmed.split(':').collect();
                    if parts.len() > 1 {
                        for t in parts[1].split(',') {
                            let clean = t.trim().trim_matches(|c| c == '\'' || c == '"' || c == '#');
                            if !clean.is_empty() { tags.push(clean.to_lowercase()); }
                        }
                    }
                }
            } else if in_tags_section && trimmed.starts_with('-') {
                // リスト形式 (- tag)
                let clean = trimmed[1..].trim().trim_matches(|c| c == '\'' || c == '"' || c == '#');
                if !clean.is_empty() { tags.push(clean.to_lowercase()); }
            } else if !trimmed.starts_with('-') {
                in_tags_section = false;
            }
        } else {
            
            // --- コードブロックの開始/終了判定 ---
            if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
                in_code_block = !in_code_block;
                continue; // 記号だけの行からは抽出しない
            }
            if in_code_block {
                continue; // コードブロック内はすべて無視
            }

            // 本文からのタグ抽出 (#tag)
            let mut in_inline_code = false; // インラインコード状態を追跡
            let mut current_tag = String::new();
            let mut capturing = false;
            let mut prev_char = ' '; // 行頭の扱いのためのダミー

            // Vec<char>への無駄なメモリ確保をやめ、直接イテレートする
            for c in line.chars() {
                if c == '`' {
                    in_inline_code = !in_inline_code;
                }

                if !in_inline_code {
                    if capturing {
                        if c.is_alphanumeric() || c == '_' || c == '-' || c == '/' {
                            current_tag.push(c);
                        } else {
                            if !current_tag.is_empty() { tags.push(current_tag.to_lowercase()); }
                            current_tag.clear();
                            capturing = false;
                        }
                    } else if c == '#' && prev_char.is_whitespace() {
                        capturing = true;
                    }
                }
                prev_char = c;
            }
            // 行末でキャプチャ中だった場合の回収
            if capturing && !current_tag.is_empty() {
                tags.push(current_tag.to_lowercase());
            }
        }
    }
    tags
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_normalize_path_key() {
        assert_eq!(
            normalize_path_key(r"C:\Vault\Notes\\Sub//File.md/"),
            if cfg!(windows) { "c:/vault/notes/sub/file.md" } else { "C:/Vault/Notes/Sub/File.md" }
        );
        assert_eq!(
            normalize_path_key(r"\\Server\Share\Notes\\File.md"),
            if cfg!(windows) { "//server/share/notes/file.md" } else { "//Server/Share/Notes/File.md" }
        );
        assert_eq!(normalize_path_key("///"), "");
    }

    #[test]
    fn test_search_files_sync_deduplicates_paths() {
        let base_dir = std::env::temp_dir().join("obcowa_search_ops_test_files");
        let sub_dir = base_dir.join("sub");
        let _ = fs::remove_dir_all(&base_dir);
        fs::create_dir_all(&sub_dir).expect("テスト用ディレクトリ作成に失敗");

        let file_a = base_dir.join("note.md");
        let file_b = sub_dir.join("note.md");
        fs::write(&file_a, "Hello keyword world").expect("テストファイルA作成に失敗");
        fs::write(&file_b, "Another keyword line").expect("テストファイルB作成に失敗");

        let raw_a = file_a.to_string_lossy().to_string();
        let slash_a = raw_a.replace('\\', "/");
        let double_slash_a = slash_a.replace("/note.md", "//note.md");
        let raw_b = file_b.to_string_lossy().to_string();

        let paths = vec![raw_a.clone(), slash_a, double_slash_a, raw_b.clone()];

        let content_hits = search_files_sync(paths.clone(), false, "keyword");
        assert_eq!(content_hits.len(), 2);
        assert_eq!(content_hits[0].path, raw_a);
        assert_eq!(content_hits[1].path, raw_b);

        let name_hits = search_files_sync(paths, true, "note");
        assert_eq!(name_hits.len(), 2);

        let _ = fs::remove_dir_all(&base_dir);
    }

    #[test]
    fn test_get_workspace_tags_sync_deduplicates_paths() {
        let base_dir = std::env::temp_dir().join("obcowa_search_ops_test_tags");
        let _ = fs::remove_dir_all(&base_dir);
        fs::create_dir_all(&base_dir).expect("テスト用ディレクトリ作成に失敗");

        let file_a = base_dir.join("tagged.md");
        fs::write(&file_a, "#work\nBody #project").expect("テストファイル作成に失敗");

        let raw_a = file_a.to_string_lossy().to_string();
        let slash_a = raw_a.replace('\\', "/").replace("/tagged.md", "//tagged.md");

        let counts = get_workspace_tags_sync(vec![raw_a, slash_a]);
        assert_eq!(counts.get("work"), Some(&1));
        assert_eq!(counts.get("project"), Some(&1));

        let _ = fs::remove_dir_all(&base_dir);
    }
}