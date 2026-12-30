<!-- 責務: ビューモード上でフロントマターのプロパティをObsidian風に表示・編集・追加・削除するコンポーネント -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import type { ComponentType } from 'svelte';
  import {
    ChevronDown,
    ChevronRight,
    Plus,
    X,
    Trash2,
    TextAlignStart,
    List,
    Tags,
    SquareCheck,
    Binary,
    Calendar,
    FileCode,
    Check,
  } from 'lucide-svelte';
  import {
    splitFrontmatter,
    parseFrontmatterProperties,
    updateFrontmatterInContent,
    parsePropertyWikiLinks,
    type FrontmatterProperty,
    type PropertyType,
  } from '../../lib/editor/frontmatterUtils';
  import { openWikiLinkTarget, openTagSearch } from './previewExtensions';
  import { workspacesStore, currentWorkspaceIndex } from '../../lib/stores';
  import { getWorkspaceNodes, buildFilenameIndex, searchFilesByName } from '../../lib/workspace/treeUtils';

  export let content: string = '';
  export let visible: boolean = true;

  const dispatch = createEventDispatcher<{ change: { content: string } }>();

  interface SuggestItem {
    name: string;
    path: string;
    baseName: string;
  }

  interface SuggestContext {
    kind: 'text' | 'listEdit' | 'listAdd';
    propIndex: number;
    itemIndex?: number;
  }

  let isCollapsed = false;
  let isComposing = false;

  // 新規プロパティ追加状態
  let isAddingProperty = false;
  let newPropKey = '';
  let newPropType: PropertyType = 'text';
  let addPropError = '';

  // キー編集状態
  let editingKeyIndex: number | null = null;
  let editingKeyDraft = '';
  let keyError = '';

  // スカラー値編集状態 (text / date / number)
  let editingValueIndex: number | null = null;
  let editingValueDraft = '';

  // リスト要素編集状態
  let editingListTarget: { propIndex: number; itemIndex: number } | null = null;
  let editingListDraft = '';

  // タグ・リスト追加用の入力欄
  let newTagInputs: Record<number, string> = {};
  let newListInputs: Record<number, string> = {};

  // 左アイコンクリックメニュー状態
  let openMenuIndex: number | null = null;
  let openMenuUpward = false;

  const EDITABLE_PROPERTY_TYPES: Array<{ type: PropertyType; label: string; icon: ComponentType }> = [
    { type: 'text', label: 'テキスト', icon: TextAlignStart },
    { type: 'list', label: 'リスト', icon: List },
    { type: 'boolean', label: '真偽', icon: SquareCheck },
    { type: 'number', label: '数値', icon: Binary },
    { type: 'date', label: '日付', icon: Calendar },
  ];

  function getPropertyTypeIcon(type: PropertyType): ComponentType {
    switch (type) {
      case 'list':
        return List;
      case 'tags':
        return Tags;
      case 'boolean':
        return SquareCheck;
      case 'number':
        return Binary;
      case 'date':
        return Calendar;
      case 'raw':
        return FileCode;
      case 'text':
      default:
        return TextAlignStart;
    }
  }

  function getPropertyTypeLabel(type: PropertyType): string {
    switch (type) {
      case 'list':
        return 'リスト';
      case 'tags':
        return 'タグ';
      case 'boolean':
        return '真偽';
      case 'number':
        return '数値';
      case 'date':
        return '日付';
      case 'raw':
        return '未対応形式';
      case 'text':
      default:
        return 'テキスト';
    }
  }

  function closePropertyMenu() {
    openMenuIndex = null;
    openMenuUpward = false;
  }

  function handleWindowClick(event: MouseEvent) {
    if (openMenuIndex === null) return;
    const target = event.target as HTMLElement | null;
    if (target && target.closest('.prop-type-anchor')) return;
    closePropertyMenu();
  }

  function togglePropertyMenu(propIndex: number, event: MouseEvent) {
    if (openMenuIndex === propIndex) {
      closePropertyMenu();
      return;
    }
    closeSuggest();
    const triggerEl = event.currentTarget as HTMLElement | null;
    if (triggerEl && typeof window !== 'undefined') {
      const rect = triggerEl.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      openMenuUpward = spaceBelow < 240 && rect.top > spaceBelow;
    } else {
      openMenuUpward = false;
    }
    openMenuIndex = propIndex;
  }

  function handleWindowKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && openMenuIndex !== null) {
      event.preventDefault();
      event.stopPropagation();
      closePropertyMenu();
    }
  }

  // Wikiリンク [[ サジェスト状態
  let suggestContext: SuggestContext | null = null;
  let suggestBracketStart = -1;
  let suggestCursorPos = 0;
  let suggestItems: SuggestItem[] = [];
  let suggestSelectedIndex = 0;

  $: split = splitFrontmatter(content || '');
  $: properties = split.hasFrontmatter ? parseFrontmatterProperties(split.yamlText) : [];
  $: visibleProperties = properties
    .map((prop, index) => ({ prop, index }))
    .filter(({ prop }) => !(prop.type === 'raw' && !prop.key));

  function focusOnMount(node: HTMLElement) {
    node.focus();
  }

  function emitPropertiesUpdate(nextProperties: FrontmatterProperty[]) {
    const updatedContent = updateFrontmatterInContent(content, nextProperties);
    if (updatedContent !== content) {
      dispatch('change', { content: updatedContent });
    }
  }

  function isTagPropKey(key: string): boolean {
    const lower = key.trim().toLowerCase();
    return lower === 'tags' || lower === 'tag';
  }

  function stripExtension(name: string): string {
    const dotIndex = name.lastIndexOf('.');
    return dotIndex !== -1 ? name.slice(0, dotIndex) : name;
  }

  function closeSuggest() {
    suggestContext = null;
    suggestItems = [];
    suggestBracketStart = -1;
    suggestCursorPos = 0;
    suggestSelectedIndex = 0;
  }

  function updateWikiSuggest(inputEl: HTMLInputElement, ctx: SuggestContext) {
    const val = inputEl.value;
    const cursorPos = inputEl.selectionStart ?? val.length;
    const beforeCursor = val.slice(0, cursorPos);
    const lastOpen = beforeCursor.lastIndexOf('[[');

    if (lastOpen === -1) {
      closeSuggest();
      return;
    }

    const afterOpen = beforeCursor.slice(lastOpen + 2);
    if (afterOpen.includes(']]') || afterOpen.includes('|') || afterOpen.includes('#') || afterOpen.includes('^')) {
      closeSuggest();
      return;
    }

    const query = afterOpen.trim();
    const nodes = getWorkspaceNodes($workspacesStore, $currentWorkspaceIndex, true);
    let items: SuggestItem[] = [];

    if (query === '') {
      const idx = buildFilenameIndex(nodes);
      const seen = new Set<string>();
      for (const nodeList of idx.values()) {
        for (const node of nodeList) {
          const p = node.path || node.original_path || '';
          const n = node.name || node.title || p.split(/[/\\]/).pop() || '';
          if (!p || !n || seen.has(p)) continue;
          seen.add(p);
          items.push({ name: n, path: p, baseName: stripExtension(n) });
          if (items.length >= 8) break;
        }
        if (items.length >= 8) break;
      }
      items.sort((a, b) => a.baseName.localeCompare(b.baseName));
    } else {
      items = searchFilesByName(nodes, query)
        .slice(0, 8)
        .map((r) => ({ name: r.name, path: r.path, baseName: stripExtension(r.name) }));
    }

    if (items.length === 0) {
      closeSuggest();
      return;
    }

    suggestContext = ctx;
    suggestBracketStart = lastOpen;
    suggestCursorPos = cursorPos;
    suggestItems = items;
    suggestSelectedIndex = 0;
  }

  function applyWikiSuggest(item: SuggestItem) {
    if (!suggestContext) return;
    const insertion = `[[${item.baseName}]]`;
    const ctx = suggestContext;

    const replaceBracket = (current: string): string => {
      const before = current.slice(0, suggestBracketStart);
      const after = current.slice(suggestCursorPos);
      const trimmedAfter = after.startsWith(']]') ? after.slice(2) : after;
      return `${before}${insertion}${trimmedAfter}`;
    };

    if (ctx.kind === 'text') {
      editingValueDraft = replaceBracket(editingValueDraft);
    } else if (ctx.kind === 'listEdit') {
      editingListDraft = replaceBracket(editingListDraft);
    } else if (ctx.kind === 'listAdd') {
      newListInputs = {
        ...newListInputs,
        [ctx.propIndex]: replaceBracket(newListInputs[ctx.propIndex] || ''),
      };
    }

    closeSuggest();
  }

  function handleSuggestKeyDown(event: KeyboardEvent): boolean {
    if (!suggestContext || suggestItems.length === 0) return false;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      suggestSelectedIndex = (suggestSelectedIndex + 1) % suggestItems.length;
      return true;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      suggestSelectedIndex = (suggestSelectedIndex - 1 + suggestItems.length) % suggestItems.length;
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      const selected = suggestItems[suggestSelectedIndex];
      if (selected) applyWikiSuggest(selected);
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSuggest();
      return true;
    }
    return false;
  }

  function openAddPropertyRow() {
    closePropertyMenu();
    isCollapsed = false;
    isAddingProperty = true;
    newPropKey = '';
    newPropType = 'text';
    addPropError = '';
  }

  function cancelAddProperty() {
    isAddingProperty = false;
    newPropKey = '';
    addPropError = '';
  }

  function commitAddProperty() {
    const trimmedKey = newPropKey.trim();
    if (!trimmedKey) {
      addPropError = 'キー名を入力してください';
      return;
    }
    const exists = properties.some((p) => p.key.trim().toLowerCase() === trimmedKey.toLowerCase());
    if (exists) {
      addPropError = '同じキー名が既に存在します';
      return;
    }

    const resolvedType: PropertyType = isTagPropKey(trimmedKey) ? 'tags' : newPropType;
    const newProp: FrontmatterProperty = {
      key: trimmedKey,
      type: resolvedType,
      value: resolvedType === 'boolean' ? 'false' : '',
      items: [],
    };

    const next = [...properties, newProp];
    const newIndex = next.length - 1;
    isAddingProperty = false;
    newPropKey = '';
    addPropError = '';
    emitPropertiesUpdate(next);

    if (resolvedType === 'text' || resolvedType === 'date' || resolvedType === 'number') {
      editingValueIndex = newIndex;
      editingValueDraft = '';
    }
  }

  function deleteProperty(propIndex: number) {
    closeSuggest();
    closePropertyMenu();
    if (editingKeyIndex === propIndex) editingKeyIndex = null;
    if (editingValueIndex === propIndex) editingValueIndex = null;
    if (editingListTarget?.propIndex === propIndex) editingListTarget = null;
    const next = properties.filter((_, idx) => idx !== propIndex);
    emitPropertiesUpdate(next);
  }

  function startEditKey(propIndex: number, currentKey: string) {
    closePropertyMenu();
    editingKeyIndex = propIndex;
    editingKeyDraft = currentKey;
    keyError = '';
  }

  function cancelEditKey() {
    editingKeyIndex = null;
    editingKeyDraft = '';
    keyError = '';
  }

  function commitEditKey(propIndex: number) {
    if (editingKeyIndex !== propIndex) return;
    const trimmed = editingKeyDraft.trim();
    if (!trimmed) {
      cancelEditKey();
      return;
    }
    const duplicate = properties.some(
      (p, idx) => idx !== propIndex && p.key.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      keyError = '重複するキー名です';
      return;
    }

    const next = properties.map((p, idx) => {
      if (idx !== propIndex) return p;
      if (isTagPropKey(trimmed)) {
        const items = p.type === 'tags' || p.type === 'list' ? p.items : p.value ? [p.value] : [];
        return { ...p, key: trimmed, type: 'tags' as PropertyType, value: '', items };
      }
      return { ...p, key: trimmed };
    });

    cancelEditKey();
    emitPropertiesUpdate(next);
  }

  function changePropertyType(propIndex: number, nextType: PropertyType) {
    closeSuggest();
    closePropertyMenu();
    const target = properties[propIndex];
    if (!target || target.type === 'raw') return;

    const next = properties.map((p, idx) => {
      if (idx !== propIndex) return p;
      if (nextType === 'tags' || nextType === 'list') {
        const items =
          p.type === 'tags' || p.type === 'list'
            ? p.items
            : p.value.trim()
              ? [p.value.trim()]
              : [];
        return { ...p, type: nextType, value: '', items };
      }
      if (nextType === 'boolean') {
        const boolVal = p.value.trim().toLowerCase() === 'true' ? 'true' : 'false';
        return { ...p, type: nextType, value: boolVal, items: [] };
      }
      const scalarVal = p.type === 'list' || p.type === 'tags' ? p.items.join(', ') : p.value;
      return { ...p, type: nextType, value: scalarVal, items: [] };
    });
    emitPropertiesUpdate(next);
  }


  function toggleBoolean(propIndex: number) {
    const next = properties.map((p, idx) =>
      idx === propIndex ? { ...p, value: p.value === 'true' ? 'false' : 'true' } : p
    );
    emitPropertiesUpdate(next);
  }

  function addTag(propIndex: number) {
    const raw = (newTagInputs[propIndex] || '').trim().replace(/^#/, '');
    if (!raw) {
      newTagInputs = { ...newTagInputs, [propIndex]: '' };
      return;
    }
    const target = properties[propIndex];
    if (!target) return;
    if (!target.items.includes(raw)) {
      const next = properties.map((p, idx) =>
        idx === propIndex ? { ...p, items: [...p.items, raw] } : p
      );
      emitPropertiesUpdate(next);
    }
    newTagInputs = { ...newTagInputs, [propIndex]: '' };
  }

  function removeTag(propIndex: number, tagIndex: number) {
    const next = properties.map((p, idx) =>
      idx === propIndex ? { ...p, items: p.items.filter((_, ti) => ti !== tagIndex) } : p
    );
    emitPropertiesUpdate(next);
  }

  function handleTagInputKeyDown(event: KeyboardEvent, propIndex: number) {
    if (isComposing || event.isComposing) return;
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addTag(propIndex);
    } else if (event.key === 'Escape') {
      newTagInputs = { ...newTagInputs, [propIndex]: '' };
    }
  }

  function startEditListItem(propIndex: number, itemIndex: number, value: string) {
    closePropertyMenu();
    editingListTarget = { propIndex, itemIndex };
    editingListDraft = value;
    closeSuggest();
  }

  function cancelEditListItem() {
    editingListTarget = null;
    editingListDraft = '';
    closeSuggest();
  }

  function commitEditListItem(propIndex: number, itemIndex: number) {
    if (!editingListTarget || editingListTarget.propIndex !== propIndex || editingListTarget.itemIndex !== itemIndex) {
      return;
    }
    closeSuggest();
    const trimmed = editingListDraft.trim();
    const next = properties.map((p, idx) => {
      if (idx !== propIndex) return p;
      const updatedItems =
        trimmed === ''
          ? p.items.filter((_, ii) => ii !== itemIndex)
          : p.items.map((item, ii) => (ii === itemIndex ? trimmed : item));
      return { ...p, items: updatedItems };
    });
    cancelEditListItem();
    emitPropertiesUpdate(next);
  }

  function removeListItem(propIndex: number, itemIndex: number) {
    closeSuggest();
    const next = properties.map((p, idx) =>
      idx === propIndex ? { ...p, items: p.items.filter((_, ii) => ii !== itemIndex) } : p
    );
    emitPropertiesUpdate(next);
  }

  function addListItem(propIndex: number) {
    const trimmed = (newListInputs[propIndex] || '').trim();
    if (!trimmed) return;
    const next = properties.map((p, idx) =>
      idx === propIndex ? { ...p, items: [...p.items, trimmed] } : p
    );
    newListInputs = { ...newListInputs, [propIndex]: '' };
    closeSuggest();
    emitPropertiesUpdate(next);
  }

  function startEditValue(propIndex: number, currentValue: string) {
    closePropertyMenu();
    editingValueIndex = propIndex;
    editingValueDraft = currentValue;
    closeSuggest();
  }

  function cancelEditValue() {
    editingValueIndex = null;
    editingValueDraft = '';
    closeSuggest();
  }

  function commitEditValue(propIndex: number) {
    if (editingValueIndex !== propIndex) return;
    closeSuggest();
    const nextVal = editingValueDraft;
    const next = properties.map((p, idx) =>
      idx === propIndex ? { ...p, value: nextVal } : p
    );
    cancelEditValue();
    emitPropertiesUpdate(next);
  }

  function isIsoDateOnly(val: string): boolean {
    return val === '' || /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
  }

  function handleCompositionStart() {
    isComposing = true;
  }

  function handleCompositionEnd() {
    isComposing = false;
  }
</script>

<svelte:window on:click={handleWindowClick} on:keydown={handleWindowKeyDown} />

{#if visible}
  <div class="prop-card" class:is-collapsed={isCollapsed}>
    <div class="prop-header">
      <button
        type="button"
        class="prop-header-toggle"
        on:click={() => {
          isCollapsed = !isCollapsed;
          if (isCollapsed) closePropertyMenu();
        }}
        title={isCollapsed ? 'プロパティを展開' : 'プロパティを折りたたむ'}
      >
        {#if isCollapsed}
          <ChevronRight size={14} />
        {:else}
          <ChevronDown size={14} />
        {/if}
        <span class="prop-header-title">PROPERTIES</span>
        {#if visibleProperties.length > 0}
          <span class="prop-header-count">{visibleProperties.length}</span>
        {/if}
      </button>

      <button
        type="button"
        class="prop-add-header-btn"
        on:click={openAddPropertyRow}
        title="プロパティを追加"
      >
        <Plus size={13} />
        <span>プロパティを追加</span>
      </button>
    </div>

    {#if !isCollapsed}
      <div class="prop-body">
        {#each visibleProperties as { prop, index } (index)}
          <div class="prop-row">
            <div class="prop-key-col">
              <div class="prop-type-anchor">
                <button
                  type="button"
                  class="prop-type-icon-btn"
                  class:is-open={openMenuIndex === index}
                  aria-label={`プロパティ「${prop.key}」の属性メニューを開く`}
                  aria-haspopup="menu"
                  aria-expanded={openMenuIndex === index}
                  title={`属性: ${getPropertyTypeLabel(prop.type)}（クリックしてメニューを開く）`}
                  on:click|stopPropagation={(e) => togglePropertyMenu(index, e)}
                >
                  <svelte:component this={getPropertyTypeIcon(prop.type)} size={14} />
                </button>

                {#if openMenuIndex === index}
                  <div
                    class="prop-type-menu"
                    class:is-upward={openMenuUpward}
                    role="menu"
                    aria-label={`プロパティ「${prop.key}」のメニュー`}
                  >
                    {#if prop.type !== 'raw' && !isTagPropKey(prop.key)}
                      <div class="prop-type-menu-heading">プロパティの種類</div>
                      {#each EDITABLE_PROPERTY_TYPES as typeOption}
                        <button
                          type="button"
                          role="menuitem"
                          class="prop-type-menu-item"
                          class:is-active={prop.type === typeOption.type}
                          on:click|stopPropagation={() => changePropertyType(index, typeOption.type)}
                        >
                          <span class="prop-type-menu-item-left">
                            <svelte:component this={typeOption.icon} size={14} />
                            <span>{typeOption.label}</span>
                          </span>
                          {#if prop.type === typeOption.type}
                            <Check size={13} class="prop-type-menu-check" />
                          {/if}
                        </button>
                      {/each}
                    {:else}
                      <div class="prop-type-menu-readonly">
                        <svelte:component this={getPropertyTypeIcon(prop.type)} size={14} />
                        <span>
                          {prop.type === 'raw' ? '未対応形式（読み取り専用）' : 'タグ（種類は固定）'}
                        </span>
                      </div>
                    {/if}

                    <div class="prop-type-menu-divider" role="separator" />

                    <button
                      type="button"
                      role="menuitem"
                      class="prop-type-menu-item is-danger"
                      on:click|stopPropagation={() => deleteProperty(index)}
                    >
                      <span class="prop-type-menu-item-left">
                        <Trash2 size={14} />
                        <span>プロパティを削除</span>
                      </span>
                    </button>
                  </div>
                {/if}
              </div>

              {#if editingKeyIndex === index}
                <div class="prop-key-edit-wrap">
                  <input
                    type="text"
                    class="prop-input prop-key-input"
                    bind:value={editingKeyDraft}
                    use:focusOnMount
                    on:compositionstart={handleCompositionStart}
                    on:compositionend={handleCompositionEnd}
                    on:keydown={(e) => {
                      if (isComposing || e.isComposing) return;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitEditKey(index);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelEditKey();
                      }
                    }}
                    on:blur={() => commitEditKey(index)}
                  />
                  {#if keyError}
                    <div class="prop-error-msg">{keyError}</div>
                  {/if}
                </div>
              {:else}
                <button
                  type="button"
                  class="prop-key-btn"
                  disabled={prop.type === 'raw'}
                  on:click={() => { if (prop.type !== 'raw') startEditKey(index, prop.key); }}
                  title={prop.type === 'raw' ? '未対応形式のため読み取り専用' : 'クリックしてキー名を編集'}
                >
                  {prop.key}
                </button>
              {/if}
            </div>

            <div class="prop-val-col">
              {#if prop.type === 'tags'}
                <div class="prop-tags-wrap">
                  {#each prop.items as tag, tagIndex}
                    <span class="prop-tag-badge">
                      <button
                        type="button"
                        class="prop-tag-link"
                        on:click={() => openTagSearch(tag)}
                        title="#{tag} を検索"
                      >
                        #{tag}
                      </button>
                      <button
                        type="button"
                        class="prop-chip-remove"
                        on:click={() => removeTag(index, tagIndex)}
                        title="タグを削除"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  {/each}
                  <input
                    type="text"
                    class="prop-inline-add-input"
                    placeholder="+ タグ"
                    value={newTagInputs[index] || ''}
                    on:input={(e) => {
                      newTagInputs = { ...newTagInputs, [index]: e.currentTarget.value };
                    }}
                    on:compositionstart={handleCompositionStart}
                    on:compositionend={handleCompositionEnd}
                    on:keydown={(e) => handleTagInputKeyDown(e, index)}
                    on:blur={() => addTag(index)}
                  />
                </div>
              {:else if prop.type === 'boolean'}
                <label class="prop-bool-label">
                  <input
                    type="checkbox"
                    class="prop-bool-checkbox"
                    checked={prop.value === 'true'}
                    on:change={() => toggleBoolean(index)}
                  />
                  <span class="prop-bool-text">{prop.value === 'true' ? 'true' : 'false'}</span>
                </label>

              {:else if prop.type === 'list'}
                <div class="prop-list-wrap">
                  {#each prop.items as item, itemIndex}
                    {#if editingListTarget && editingListTarget.propIndex === index && editingListTarget.itemIndex === itemIndex}
                      <div class="prop-suggest-anchor">
                        <input
                          type="text"
                          class="prop-input prop-chip-input"
                          bind:value={editingListDraft}
                          use:focusOnMount
                          on:compositionstart={handleCompositionStart}
                          on:compositionend={handleCompositionEnd}
                          on:input={(e) => updateWikiSuggest(e.currentTarget, { kind: 'listEdit', propIndex: index, itemIndex })}
                          on:keydown={(e) => {
                            if (isComposing || e.isComposing) return;
                            if (handleSuggestKeyDown(e)) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitEditListItem(index, itemIndex);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelEditListItem();
                            }
                          }}
                          on:blur={() => commitEditListItem(index, itemIndex)}
                        />
                        {#if suggestContext && suggestContext.kind === 'listEdit' && suggestContext.propIndex === index && suggestContext.itemIndex === itemIndex && suggestItems.length > 0}
                          <div class="prop-suggest-menu">
                            {#each suggestItems as sItem, sIdx}
                              <button
                                type="button"
                                class="prop-suggest-item"
                                class:is-selected={sIdx === suggestSelectedIndex}
                                on:mousedown|preventDefault={() => applyWikiSuggest(sItem)}
                              >
                                <span class="prop-suggest-name">{sItem.baseName}</span>
                              </button>
                            {/each}
                          </div>
                        {/if}
                      </div>
                    {:else}
                      <span class="prop-list-chip">
                        <!-- svelte-ignore a11y-click-events-have-key-events -->
                        <!-- svelte-ignore a11y-no-static-element-interactions -->
                        <span
                          class="prop-list-chip-content"
                          on:click={() => startEditListItem(index, itemIndex, item)}
                          title="クリックして編集"
                        >
                          {#each parsePropertyWikiLinks(item) as token}
                            {#if token.type === 'wikilink'}
                              <a
                                href="#wikilink"
                                class="prop-wiki-link"
                                on:click|preventDefault|stopPropagation={() => openWikiLinkTarget(token.target)}
                              >
                                {token.display}
                              </a>
                            {:else}
                              <span>{token.text}</span>
                            {/if}
                          {/each}
                        </span>
                        <button
                          type="button"
                          class="prop-chip-remove"
                          on:click={() => removeListItem(index, itemIndex)}
                          title="要素を削除"
                        >
                          <X size={11} />
                        </button>
                      </span>
                    {/if}
                  {/each}

                  <div class="prop-suggest-anchor">
                    <input
                      type="text"
                      class="prop-inline-add-input"
                      placeholder="+ 項目を追加"
                      value={newListInputs[index] || ''}
                      on:compositionstart={handleCompositionStart}
                      on:compositionend={handleCompositionEnd}
                      on:input={(e) => {
                        newListInputs = { ...newListInputs, [index]: e.currentTarget.value };
                        updateWikiSuggest(e.currentTarget, { kind: 'listAdd', propIndex: index });
                      }}
                      on:keydown={(e) => {
                        if (isComposing || e.isComposing) return;
                        if (handleSuggestKeyDown(e)) return;
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addListItem(index);
                        } else if (e.key === 'Escape') {
                          newListInputs = { ...newListInputs, [index]: '' };
                          closeSuggest();
                        }
                      }}
                      on:blur={() => {
                        closeSuggest();
                        addListItem(index);
                      }}
                    />
                    {#if suggestContext && suggestContext.kind === 'listAdd' && suggestContext.propIndex === index && suggestItems.length > 0}
                      <div class="prop-suggest-menu">
                        {#each suggestItems as sItem, sIdx}
                          <button
                            type="button"
                            class="prop-suggest-item"
                            class:is-selected={sIdx === suggestSelectedIndex}
                            on:mousedown|preventDefault={() => applyWikiSuggest(sItem)}
                          >
                            <span class="prop-suggest-name">{sItem.baseName}</span>
                          </button>
                        {/each}
                      </div>
                    {/if}
                  </div>
                </div>
              {:else if prop.type === 'raw'}
                <pre class="prop-raw-pre">{prop.rawText ?? prop.value}</pre>
              {:else}
                {#if editingValueIndex === index}
                  <div class="prop-suggest-anchor prop-full-width">
                    {#if prop.type === 'date' && isIsoDateOnly(editingValueDraft)}
                      <input
                        type="date"
                        class="prop-input"
                        bind:value={editingValueDraft}
                        use:focusOnMount
                        on:keydown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitEditValue(index);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEditValue();
                          }
                        }}
                        on:blur={() => commitEditValue(index)}
                      />
                    {:else if prop.type === 'number'}
                      <input
                        type="number"
                        step="any"
                        class="prop-input"
                        bind:value={editingValueDraft}
                        use:focusOnMount
                        on:compositionstart={handleCompositionStart}
                        on:compositionend={handleCompositionEnd}
                        on:keydown={(e) => {
                          if (isComposing || e.isComposing) return;
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitEditValue(index);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEditValue();
                          }
                        }}
                        on:blur={() => commitEditValue(index)}
                      />
                    {:else}
                      <input
                        type="text"
                        class="prop-input"
                        bind:value={editingValueDraft}
                        use:focusOnMount
                        on:compositionstart={handleCompositionStart}
                        on:compositionend={handleCompositionEnd}
                        on:input={(e) => updateWikiSuggest(e.currentTarget, { kind: 'text', propIndex: index })}
                        on:keydown={(e) => {
                          if (isComposing || e.isComposing) return;
                          if (handleSuggestKeyDown(e)) return;
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitEditValue(index);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEditValue();
                          }
                        }}
                        on:blur={() => commitEditValue(index)}
                      />
                      {#if suggestContext && suggestContext.kind === 'text' && suggestContext.propIndex === index && suggestItems.length > 0}
                        <div class="prop-suggest-menu">
                          {#each suggestItems as sItem, sIdx}
                            <button
                              type="button"
                              class="prop-suggest-item"
                              class:is-selected={sIdx === suggestSelectedIndex}
                              on:mousedown|preventDefault={() => applyWikiSuggest(sItem)}
                            >
                              <span class="prop-suggest-name">{sItem.baseName}</span>
                            </button>
                          {/each}
                        </div>
                      {/if}
                    {/if}
                  </div>
                {:else}
                  <!-- svelte-ignore a11y-click-events-have-key-events -->
                  <!-- svelte-ignore a11y-no-static-element-interactions -->
                  <div
                    class="prop-scalar-display"
                    on:click={() => startEditValue(index, prop.value)}
                    title="クリックして編集"
                  >
                    {#if prop.value === ''}
                      <span class="prop-empty-placeholder">空（クリックして入力）</span>
                    {:else if prop.type === 'text'}
                      {#each parsePropertyWikiLinks(prop.value) as token}
                        {#if token.type === 'wikilink'}
                          <a
                            href="#wikilink"
                            class="prop-wiki-link"
                            on:click|preventDefault|stopPropagation={() => openWikiLinkTarget(token.target)}
                          >
                            {token.display}
                          </a>
                        {:else}
                          <span>{token.text}</span>
                        {/if}
                      {/each}
                    {:else}
                      <span>{prop.value}</span>
                    {/if}
                  </div>
                {/if}
              {/if}
            </div>
          </div>
        {/each}

        {#if isAddingProperty}
          <div class="prop-row prop-add-row">
            <div class="prop-key-col">
              <span class="prop-type-icon-static" aria-hidden="true">
                <svelte:component this={getPropertyTypeIcon(newPropType)} size={14} />
              </span>
              <div class="prop-key-edit-wrap">
                <input
                  type="text"
                  class="prop-input prop-key-input"
                  placeholder="プロパティ名（例: status, tags）"
                  bind:value={newPropKey}
                  use:focusOnMount
                  on:compositionstart={handleCompositionStart}
                  on:compositionend={handleCompositionEnd}
                  on:input={() => {
                    addPropError = '';
                    if (isTagPropKey(newPropKey)) newPropType = 'tags';
                  }}
                  on:keydown={(e) => {
                    if (isComposing || e.isComposing) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitAddProperty();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelAddProperty();
                    }
                  }}
                />
              </div>
            </div>
            <div class="prop-val-col prop-add-controls">
              <select class="prop-type-select" bind:value={newPropType}>
                <option value="text">テキスト</option>
                <option value="list">リスト</option>
                <option value="tags">タグ</option>
                <option value="boolean">真偽</option>
                <option value="number">数値</option>
                <option value="date">日付</option>
              </select>
              <button type="button" class="prop-confirm-btn" on:click={commitAddProperty}>追加</button>
              <button type="button" class="prop-cancel-btn" on:click={cancelAddProperty}>キャンセル</button>
              {#if addPropError}
                <span class="prop-error-msg">{addPropError}</span>
              {/if}
            </div>
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .prop-card {
    border-bottom: 1px solid color-mix(in srgb, var(--text-color) 12%, transparent);
/*    background-color: color-mix(in srgb, var(--menu-bg) 45%, var(--bg-color));*/
    background-color: var(--bg-color);
/*    border-radius: 6px;*/
    margin-bottom: 1.25rem;
    font-size: 0.875rem;
    color: var(--text-color);
  }

  .prop-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.35rem 0.65rem;
    border-bottom: 1px solid color-mix(in srgb, var(--text-color) 10%, transparent);
  }

  .prop-card.is-collapsed .prop-header {
    border-bottom: none;
  }

  .prop-header-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    background: transparent;
    border: none;
    color: var(--text-color);
    opacity: 0.72;
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    cursor: pointer;
    padding: 0.15rem 0.2rem;
  }

  .prop-header-toggle:hover {
    opacity: 1;
  }

  .prop-header-count {
    font-size: 0.7rem;
    font-weight: 500;
    padding: 0 0.4rem;
    border-radius: 9999px;
    background-color: color-mix(in srgb, var(--text-color) 10%, transparent);
  }

  .prop-add-header-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 4px;
    color: color-mix(in srgb, var(--text-color) 75%, transparent);
    font-size: 0.75rem;
    padding: 0.15rem 0.45rem;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .prop-add-header-btn:hover {
    background-color: var(--active-highlight-bg);
    color: var(--accent-color);
  }

  .prop-body {
    padding: 0.35rem 0.65rem;
  }

  .prop-row {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.3rem 0;
    border-bottom: 1px solid color-mix(in srgb, var(--text-color) 6%, transparent);
  }

  .prop-row:last-child {
    border-bottom: none;
  }

  .prop-key-col {
    width: 180px;
    max-width: 45%;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 1.65rem;
  }

  .prop-type-anchor {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .prop-type-icon-btn,
  .prop-type-icon-static {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.4rem;
    height: 1.4rem;
    padding: 0;
    border-radius: 4px;
    color: color-mix(in srgb, var(--text-color) 62%, transparent);
    flex-shrink: 0;
  }

  .prop-type-icon-btn {
    background: transparent;
    border: none;
    cursor: pointer;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .prop-type-icon-btn:hover,
  .prop-type-icon-btn.is-open {
    background-color: var(--active-highlight-bg);
    color: var(--text-color);
  }

  .prop-type-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 40;
    min-width: 176px;
    background-color: var(--menu-bg);
    border: 1px solid color-mix(in srgb, var(--text-color) 18%, transparent);
    border-radius: 6px;
    padding: 0.25rem;
    box-shadow: 0 6px 18px color-mix(in srgb, var(--bg-color) 55%, transparent);
  }

  .prop-type-menu.is-upward {
    top: auto;
    bottom: calc(100% + 4px);
  }

  .prop-type-menu-heading {
    font-size: 0.7rem;
    font-weight: 600;
    color: color-mix(in srgb, var(--text-color) 55%, transparent);
    padding: 0.2rem 0.5rem 0.15rem;
    user-select: none;
  }

  .prop-type-menu-readonly {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 0.75rem;
    color: color-mix(in srgb, var(--text-color) 65%, transparent);
    padding: 0.3rem 0.5rem;
    user-select: none;
  }

  .prop-type-menu-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
    background: transparent;
    border: none;
    border-radius: 4px;
    color: var(--text-color);
    font-size: 0.8rem;
    padding: 0.3rem 0.5rem;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }

  .prop-type-menu-item:hover {
    background-color: var(--active-highlight-bg);
  }

  .prop-type-menu-item.is-active {
    color: color-mix(in srgb, var(--accent-color) 80%, var(--text-color));
    font-weight: 500;
  }

  .prop-type-menu-item.is-danger:hover {
    color: var(--accent-color);
  }

  .prop-type-menu-item-left {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }

  :global(.prop-type-menu-check) {
    color: var(--accent-color);
    flex-shrink: 0;
  }

  .prop-type-menu-divider {
    height: 1px;
    background-color: color-mix(in srgb, var(--text-color) 12%, transparent);
    margin: 0.25rem 0.2rem;
  }

  .prop-key-btn {
    background: transparent;
    border: none;
    color: color-mix(in srgb, var(--text-color) 78%, transparent);
    font-weight: 500;
    font-size: 0.825rem;
    text-align: left;
    padding: 0.1rem 0.3rem;
    border-radius: 4px;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }

  .prop-key-btn:hover:not(:disabled) {
    background-color: var(--active-highlight-bg);
    color: var(--text-color);
  }

  .prop-key-btn:disabled {
    cursor: default;
    opacity: 0.65;
  }

  .prop-key-edit-wrap {
    flex: 1;
    min-width: 0;
  }

  .prop-type-select {
    background-color: var(--bg-color);
    color: var(--text-color);
    border: 1px solid color-mix(in srgb, var(--text-color) 18%, transparent);
    border-radius: 4px;
    font-size: 0.7rem;
    padding: 0.1rem 0.2rem;
    cursor: pointer;
  }

  .prop-val-col {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    min-height: 1.65rem;
  }

  .prop-tags-wrap,
  .prop-list-wrap {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
    width: 100%;
  }

  .prop-tag-badge,
  .prop-list-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    padding: 0.1rem 0.45rem;
    border-radius: 9999px;
    font-size: 0.78rem;
    background-color: color-mix(in srgb, var(--accent-color) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent-color) 28%, transparent);
  }

  .prop-list-chip {
    border-radius: 5px;
    background-color: color-mix(in srgb, var(--text-color) 7%, transparent);
    border-color: color-mix(in srgb, var(--text-color) 14%, transparent);
  }

  .prop-tag-link {
    background: transparent;
    border: none;
    padding: 0;
    color: color-mix(in srgb, var(--accent-color) 80%, var(--text-color));
    font-size: inherit;
    cursor: pointer;
  }

  .prop-tag-link:hover {
    color: var(--accent-color);
    text-decoration: underline;
  }

  .prop-list-chip-content {
    cursor: pointer;
    color: var(--text-color);
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.1rem;
  }

  .prop-chip-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    padding: 0.05rem;
    border-radius: 9999px;
    color: color-mix(in srgb, var(--text-color) 65%, transparent);
    cursor: pointer;
  }

  .prop-chip-remove:hover {
    color: var(--accent-color);
    background-color: var(--active-highlight-bg);
  }

  .prop-inline-add-input {
    background: transparent;
    border: 1px dashed color-mix(in srgb, var(--text-color) 18%, transparent);
    border-radius: 4px;
    color: var(--text-color);
    font-size: 0.78rem;
    padding: 0.12rem 0.4rem;
    min-width: 90px;
    max-width: 160px;
    outline: none;
  }

  .prop-inline-add-input:focus {
    border-style: solid;
    border-color: var(--accent-color);
    background-color: var(--bg-color);
  }

  .prop-input {
    width: 100%;
    background-color: var(--bg-color);
    color: var(--text-color);
    border: 1px solid var(--accent-color);
    border-radius: 4px;
    padding: 0.18rem 0.45rem;
    font-size: 0.85rem;
    outline: none;
  }

  .prop-key-input {
    font-size: 0.825rem;
  }

  .prop-chip-input {
    width: 160px;
  }

  .prop-full-width {
    width: 100%;
  }

  .prop-scalar-display {
    width: 100%;
    min-height: 1.5rem;
    padding: 0.15rem 0.35rem;
    border-radius: 4px;
    cursor: text;
    line-height: 1.5;
    word-break: break-word;
  }

  .prop-scalar-display:hover {
    background-color: color-mix(in srgb, var(--active-highlight-bg) 70%, transparent);
  }

  .prop-empty-placeholder {
    opacity: 0.45;
    font-size: 0.8rem;
  }

  .prop-wiki-link {
    color: color-mix(in srgb, var(--accent-color) 80%, var(--text-color));
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, var(--accent-color) 40%, transparent);
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .prop-wiki-link:hover {
    color: var(--accent-color);
    text-decoration-color: var(--accent-color);
  }

  .prop-bool-label {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    cursor: pointer;
    padding: 0.1rem 0.25rem;
  }

  .prop-bool-checkbox {
    accent-color: var(--accent-color);
    cursor: pointer;
  }

  .prop-bool-text {
    font-size: 0.82rem;
    opacity: 0.8;
  }

  .prop-raw-pre {
    margin: 0;
    padding: 0.3rem 0.45rem;
    border-radius: 4px;
    background-color: color-mix(in srgb, var(--text-color) 6%, transparent);
    font-size: 0.78rem;
    white-space: pre-wrap;
    width: 100%;
    opacity: 0.85;
  }

  .prop-suggest-anchor {
    position: relative;
  }

  .prop-suggest-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 2px);
    z-index: 30;
    min-width: 200px;
    max-width: 320px;
    max-height: 200px;
    overflow-y: auto;
    background-color: var(--menu-bg);
    border: 1px solid color-mix(in srgb, var(--text-color) 20%, transparent);
    border-radius: 6px;
    padding: 0.2rem;
  }

  .prop-suggest-item {
    display: flex;
    width: 100%;
    text-align: left;
    background: transparent;
    border: none;
    color: var(--text-color);
    padding: 0.3rem 0.5rem;
    border-radius: 4px;
    font-size: 0.8rem;
    cursor: pointer;
  }

  .prop-suggest-item:hover,
  .prop-suggest-item.is-selected {
    background-color: var(--active-highlight-bg);
    color: var(--accent-color);
  }

  .prop-suggest-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .prop-add-controls {
    gap: 0.4rem;
  }

  .prop-confirm-btn,
  .prop-cancel-btn {
    border-radius: 4px;
    font-size: 0.75rem;
    padding: 0.18rem 0.55rem;
    cursor: pointer;
    border: 1px solid color-mix(in srgb, var(--text-color) 20%, transparent);
  }

  .prop-confirm-btn {
    background-color: var(--accent-color);
    color: var(--bg-color);
    border-color: var(--accent-color);
    font-weight: 600;
  }

  .prop-cancel-btn {
    background-color: transparent;
    color: var(--text-color);
  }

  .prop-cancel-btn:hover {
    background-color: var(--active-highlight-bg);
  }

  .prop-error-msg {
    font-size: 0.72rem;
    color: var(--accent-color);
    margin-top: 0.15rem;
  }
</style>


