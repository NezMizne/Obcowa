// フロントマター（YAML）の分離・パース・シリアライズ・書き換え・Wikiリンク解析を行う純粋関数群

export type PropertyType = 'text' | 'list' | 'tags' | 'boolean' | 'number' | 'date' | 'raw';

export interface FrontmatterProperty {
    key: string;
    type: PropertyType;
    value: string;
    items: string[];
    rawText?: string;
}

export interface SplitFrontmatterResult {
    hasFrontmatter: boolean;
    bom: string;
    eol: '\r\n' | '\n';
    yamlText: string;
    closingNewline: string;
    body: string;
}

export type PropertyValueToken =
    | { type: 'text'; text: string }
    | {
          type: 'wikilink';
          raw: string;
          target: string;
          heading?: string;
          blockId?: string;
          display: string;
      };

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const NUMBER_REGEX = /^-?\d+(?:\.\d+)?$/;

/**
 * BOM・改行コード（\r\n / \n）を保ったまま、フロントマター部分と本文に分離する
 */
export function splitFrontmatter(content: string): SplitFrontmatterResult {
    const bom = content.startsWith('\uFEFF') ? '\uFEFF' : '';
    const withoutBom = bom ? content.slice(1) : content;
    const defaultEol: '\r\n' | '\n' = withoutBom.includes('\r\n') ? '\r\n' : '\n';

    const openMatch = withoutBom.match(/^---(\r?\n)/);
    if (!openMatch) {
        return {
            hasFrontmatter: false,
            bom,
            eol: defaultEol,
            yamlText: '',
            closingNewline: '',
            body: withoutBom,
        };
    }

    const eol: '\r\n' | '\n' = openMatch[1] === '\r\n' ? '\r\n' : '\n';
    let pos = openMatch[0].length;
    const yamlLines: string[] = [];

    while (pos <= withoutBom.length) {
        const nextNl = withoutBom.indexOf('\n', pos);
        const lineEnd = nextNl === -1 ? withoutBom.length : nextNl;
        const rawLine = withoutBom.slice(pos, lineEnd);
        const lineNoCr = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

        if (lineNoCr === '---') {
            let closingNewline = '';
            let bodyStart = lineEnd;
            if (nextNl !== -1) {
                closingNewline = lineEnd > pos && withoutBom[lineEnd - 1] === '\r' ? '\r\n' : '\n';
                bodyStart = nextNl + 1;
            }
            return {
                hasFrontmatter: true,
                bom,
                eol,
                yamlText: yamlLines.join(eol),
                closingNewline,
                body: withoutBom.slice(bodyStart),
            };
        }

        if (nextNl === -1) {
            break;
        }

        yamlLines.push(lineNoCr);
        pos = nextNl + 1;
    }

    return {
        hasFrontmatter: false,
        bom,
        eol: defaultEol,
        yamlText: '',
        closingNewline: '',
        body: withoutBom,
    };
}

function unquoteYamlString(raw: string): { value: string; wasQuoted: boolean } {
    const trimmed = raw.trim();
    if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        const inner = trimmed.slice(1, -1);
        const unescaped = inner
            .replace(/\\"/g, '"')
            .replace(/\\n/g, '\n')
            .replace(/\\t/g, '\t')
            .replace(/\\\\/g, '\\');
        return { value: unescaped, wasQuoted: true };
    }
    if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
        const inner = trimmed.slice(1, -1).replace(/''/g, "'");
        return { value: inner, wasQuoted: true };
    }
    return { value: trimmed, wasQuoted: false };
}

function isSimpleWikiLinkScalar(trimmed: string): boolean {
    if (!trimmed.startsWith('[[') || !trimmed.endsWith(']]')) return false;
    const inner = trimmed.slice(2, -2);
    return !inner.includes(']]') && !inner.includes('[[');
}

function splitInlineArrayElements(inner: string): string[] {
    const items: string[] = [];
    let current = '';
    let inSingle = false;
    let inDouble = false;
    let wikiDepth = 0;

    for (let i = 0; i < inner.length; i++) {
        const ch = inner[i];
        const next = inner[i + 1];

        if (inDouble) {
            current += ch;
            if (ch === '\\' && i + 1 < inner.length) {
                current += inner[++i];
            } else if (ch === '"') {
                inDouble = false;
            }
            continue;
        }

        if (inSingle) {
            current += ch;
            if (ch === "'" && next === "'") {
                current += inner[++i];
            } else if (ch === "'") {
                inSingle = false;
            }
            continue;
        }

        if (ch === '"') {
            inDouble = true;
            current += ch;
            continue;
        }

        if (ch === "'") {
            inSingle = true;
            current += ch;
            continue;
        }

        if (ch === '[' && next === '[') {
            wikiDepth++;
            current += '[[';
            i++;
            continue;
        }

        if (ch === ']' && next === ']' && wikiDepth > 0) {
            wikiDepth--;
            current += ']]';
            i++;
            continue;
        }

        if (ch === ',' && wikiDepth === 0) {
            const cleaned = unquoteYamlString(current).value.trim();
            if (cleaned !== '') items.push(cleaned);
            current = '';
            continue;
        }

        current += ch;
    }

    const last = unquoteYamlString(current).value.trim();
    if (last !== '') items.push(last);

    return items;
}

function findTopLevelColon(line: string): number {
    let inSingle = false;
    let inDouble = false;

    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inDouble) {
            if (ch === '\\') i++;
            else if (ch === '"') inDouble = false;
            continue;
        }
        if (inSingle) {
            if (ch === "'" && line[i + 1] === "'") i++;
            else if (ch === "'") inSingle = false;
            continue;
        }
        if (ch === '"') {
            inDouble = true;
        } else if (ch === "'") {
            inSingle = true;
        } else if (ch === ':') {
            const next = line[i + 1];
            if (next === undefined || next === ' ' || next === '\t') {
                return i;
            }
        }
    }
    return -1;
}

function inferScalarType(unquoted: string, wasQuoted: boolean): PropertyType {
    if (!wasQuoted) {
        const lower = unquoted.toLowerCase();
        if (lower === 'true' || lower === 'false') {
            return 'boolean';
        }
        if (NUMBER_REGEX.test(unquoted)) {
            return 'number';
        }
    }
    if (ISO_DATE_REGEX.test(unquoted)) {
        return 'date';
    }
    return 'text';
}

function isTagKey(key: string): boolean {
    const lower = key.trim().toLowerCase();
    return lower === 'tags' || lower === 'tag';
}

function normalizeTagValue(raw: string): string {
    return raw.trim().replace(/^#/, '');
}

/**
 * フロントマターのYAML文字列をプロパティ配列にパースする
 * 未対応のネスト構造やコメントも raw として極力保持しデータ破壊を防ぐ
 */
export function parseFrontmatterProperties(yamlText: string): FrontmatterProperty[] {
    if (!yamlText.trim()) return [];

    const lines = yamlText.split(/\r?\n/);
    const properties: FrontmatterProperty[] = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (trimmed === '') {
            i++;
            continue;
        }

        if (trimmed.startsWith('#') || /^[ \t]/.test(line)) {
            properties.push({
                key: '',
                type: 'raw',
                value: line,
                items: [],
                rawText: line,
            });
            i++;
            continue;
        }

        const colonIndex = findTopLevelColon(line);
        if (colonIndex === -1) {
            properties.push({
                key: '',
                type: 'raw',
                value: line,
                items: [],
                rawText: line,
            });
            i++;
            continue;
        }

        const rawKey = line.slice(0, colonIndex).trim();
        const key = unquoteYamlString(rawKey).value;
        const rest = line.slice(colonIndex + 1).trim();

        if (/^[|>][+-]?\d*$/.test(rest)) {
            const blockLines = [line];
            let j = i + 1;
            while (j < lines.length && (/^[ \t]+/.test(lines[j]) || lines[j].trim() === '')) {
                blockLines.push(lines[j]);
                j++;
            }
            const rawText = blockLines.join('\n').replace(/\n+$/, '');
            properties.push({
                key,
                type: 'raw',
                value: rawText,
                items: [],
                rawText,
            });
            i = j;
            continue;
        }

        if (rest !== '') {
            if (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1])) {
                const blockLines = [line];
                let j = i + 1;
                while (j < lines.length && (/^[ \t]+/.test(lines[j]) || lines[j].trim() === '')) {
                    blockLines.push(lines[j]);
                    j++;
                }
                const rawText = blockLines.join('\n').replace(/\n+$/, '');
                properties.push({
                    key,
                    type: 'raw',
                    value: rawText,
                    items: [],
                    rawText,
                });
                i = j;
                continue;
            }

            if (rest.startsWith('[') && rest.endsWith(']') && !isSimpleWikiLinkScalar(rest)) {
                const parsedItems = splitInlineArrayElements(rest.slice(1, -1));
                if (isTagKey(key)) {
                    properties.push({
                        key,
                        type: 'tags',
                        value: '',
                        items: [...new Set(parsedItems.map(normalizeTagValue).filter(Boolean))],
                    });
                } else {
                    properties.push({
                        key,
                        type: 'list',
                        value: '',
                        items: parsedItems,
                    });
                }
                i++;
                continue;
            }

            if (isTagKey(key)) {
                const unquoted = unquoteYamlString(rest);
                const tagItems = unquoted.wasQuoted
                    ? [normalizeTagValue(unquoted.value)].filter(Boolean)
                    : unquoted.value.split(',').map(normalizeTagValue).filter(Boolean);
                properties.push({
                    key,
                    type: 'tags',
                    value: '',
                    items: [...new Set(tagItems)],
                });
                i++;
                continue;
            }

            const { value, wasQuoted } = unquoteYamlString(rest);
            const propType = inferScalarType(value, wasQuoted);
            const normalizedVal =
                propType === 'boolean' ? (value.toLowerCase() === 'true' ? 'true' : 'false') : value;

            properties.push({
                key,
                type: propType,
                value: normalizedVal,
                items: [],
            });
            i++;
            continue;
        }

        const childLines: string[] = [];
        let j = i + 1;
        while (j < lines.length) {
            const child = lines[j];
            const childTrimmed = child.trim();
            if (childTrimmed === '') {
                let k = j + 1;
                while (k < lines.length && lines[k].trim() === '') k++;
                if (k < lines.length && /^[ \t]*-\s/.test(lines[k])) {
                    childLines.push(child);
                    j++;
                    continue;
                }
                break;
            }
            if (/^[ \t]+/.test(child) || childTrimmed.startsWith('- ') || childTrimmed === '-') {
                childLines.push(child);
                j++;
                continue;
            }
            break;
        }

        const nonEmptyChildren = childLines.filter((l) => l.trim() !== '');
        if (nonEmptyChildren.length === 0) {
            properties.push({
                key,
                type: isTagKey(key) ? 'tags' : 'text',
                value: '',
                items: [],
            });
            i = j;
            continue;
        }

        const baseIndent = nonEmptyChildren[0].match(/^[ \t]*/)?.[0].length ?? 0;
        const isSimpleList = nonEmptyChildren.every((child) => {
            const indent = child.match(/^[ \t]*/)?.[0].length ?? 0;
            const t = child.trim();
            if (indent !== baseIndent) return false;
            if (!(t.startsWith('- ') || t === '-')) return false;
            const itemContent = t === '-' ? '' : t.slice(2).trim();
            if (
                itemContent !== '' &&
                !itemContent.startsWith('"') &&
                !itemContent.startsWith("'") &&
                !isSimpleWikiLinkScalar(itemContent) &&
                /^[^\[\]{}]+:\s/.test(itemContent)
            ) {
                return false;
            }
            return true;
        });

        if (!isSimpleList) {
            const rawText = [line, ...childLines].join('\n').replace(/\n+$/, '');
            properties.push({
                key,
                type: 'raw',
                value: rawText,
                items: [],
                rawText,
            });
            i = j;
            continue;
        }

        const listItems = nonEmptyChildren
            .map((child) => {
                const t = child.trim();
                const rawItem = t === '-' ? '' : t.slice(2).trim();
                return unquoteYamlString(rawItem).value;
            })
            .filter((item) => item !== '');

        if (isTagKey(key)) {
            properties.push({
                key,
                type: 'tags',
                value: '',
                items: [...new Set(listItems.map(normalizeTagValue).filter(Boolean))],
            });
        } else {
            properties.push({
                key,
                type: 'list',
                value: '',
                items: listItems,
            });
        }

        i = j;
    }

    return properties;
}

function isAlreadyDoubleQuoted(value: string): boolean {
    if (value.length < 2 || !value.startsWith('"') || !value.endsWith('"')) return false;
    for (let i = 1; i < value.length - 1; i++) {
        if (value[i] === '\\') {
            i++;
            continue;
        }
        if (value[i] === '"') return false;
    }
    return true;
}

function formatYamlString(value: string, forceQuoteForNonText = false): string {
    if (value === '') return '';

    if (isAlreadyDoubleQuoted(value)) {
        const inner = value.slice(1, -1);
        if (inner.includes('[[') || inner.includes(']]')) {
            return value;
        }
    }

    const hasWikiLink = value.includes('[[') || value.includes(']]');
    const needsQuotes =
        hasWikiLink ||
        forceQuoteForNonText ||
        value.trim() !== value ||
        value.includes('\n') ||
        value.includes(': ') ||
        value.endsWith(':') ||
        value.includes(' #') ||
        /^[[\]{}&*!|>'\"%@`#?,-]/.test(value);

    if (!needsQuotes) {
        return value;
    }

    const escaped = value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n');
    return `"${escaped}"`;
}

function formatYamlKey(key: string): string {
    const trimmed = key.trim();
    if (trimmed === '') return '""';
    if (/[:#\n]/.test(trimmed) || trimmed.startsWith('-')) {
        return `"${trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }
    return trimmed;
}

/**
 * プロパティ配列を YAML 文字列にシリアライズする
 */
export function serializeFrontmatterProperties(properties: FrontmatterProperty[]): string {
    const lines: string[] = [];

    for (const prop of properties) {
        if (prop.type === 'raw') {
            const raw = prop.rawText ?? prop.value;
            if (raw !== '') {
                lines.push(raw);
            }
            continue;
        }

        const key = prop.key.trim();
        if (!key) continue;
        const formattedKey = formatYamlKey(key);

        if (prop.type === 'tags') {
            const cleanTags = [...new Set(prop.items.map(normalizeTagValue).filter(Boolean))];
            if (cleanTags.length === 0) {
                lines.push(`${formattedKey}: []`);
            } else {
                lines.push(`${formattedKey}:`);
                for (const tag of cleanTags) {
                    const needsQuote =
                        tag.includes('[[') ||
                        tag.includes(']]') ||
                        tag.includes(': ') ||
                        /^[[\]{}&*!|>'\"%@`#?,-]/.test(tag);
                    lines.push(`  - ${needsQuote ? formatYamlString(tag) : tag}`);
                }
            }
            continue;
        }

        if (prop.type === 'list') {
            const cleanItems = prop.items.filter((item) => item !== '');
            if (cleanItems.length === 0) {
                lines.push(`${formattedKey}: []`);
            } else {
                lines.push(`${formattedKey}:`);
                for (const item of cleanItems) {
                    lines.push(`  - ${formatYamlString(item)}`);
                }
            }
            continue;
        }

        if (prop.type === 'boolean') {
            const boolStr = prop.value.trim().toLowerCase() === 'true' ? 'true' : 'false';
            lines.push(`${formattedKey}: ${boolStr}`);
            continue;
        }

        if (prop.type === 'number') {
            const trimmed = prop.value.trim();
            if (trimmed === '') {
                lines.push(`${formattedKey}:`);
            } else if (NUMBER_REGEX.test(trimmed)) {
                lines.push(`${formattedKey}: ${trimmed}`);
            } else {
                lines.push(`${formattedKey}: ${formatYamlString(prop.value)}`);
            }
            continue;
        }

        if (prop.type === 'date') {
            const trimmed = prop.value.trim();
            if (trimmed === '') {
                lines.push(`${formattedKey}:`);
            } else {
                lines.push(`${formattedKey}: ${formatYamlString(trimmed)}`);
            }
            continue;
        }

        if (prop.value === '') {
            lines.push(`${formattedKey}:`);
        } else {
            const lower = prop.value.trim().toLowerCase();
            const looksLikeTypedLiteral =
                lower === 'true' ||
                lower === 'false' ||
                NUMBER_REGEX.test(prop.value.trim());
            lines.push(`${formattedKey}: ${formatYamlString(prop.value, looksLikeTypedLiteral)}`);
        }
    }

    return lines.join('\n');
}


/**
 * 元の改行コードを維持しつつ、本文中のフロントマターを更新する
 * - 未存在なら先頭に新規生成
 * - プロパティが空になった場合はフロントマターブロックを除去
 */
export function updateFrontmatterInContent(content: string, properties: FrontmatterProperty[]): string {
    const split = splitFrontmatter(content);
    const serialized = serializeFrontmatterProperties(properties);

    if (serialized.trim() === '') {
        if (!split.hasFrontmatter) {
            return content;
        }
        const cleanedBody = split.body.replace(/^(?:\r?\n)+/, '');
        return `${split.bom}${cleanedBody}`;
    }

    const normalizedYaml = serialized.replace(/\r?\n/g, split.eol);

    if (split.hasFrontmatter) {
        const afterClose = split.closingNewline || (split.body ? split.eol : '');
        return `${split.bom}---${split.eol}${normalizedYaml}${split.eol}---${afterClose}${split.body}`;
    }

    if (split.body === '') {
        return `${split.bom}---${split.eol}${normalizedYaml}${split.eol}---${split.eol}`;
    }

    const bodyPart =
        split.body.startsWith('\n') || split.body.startsWith('\r\n')
            ? split.body
            : `${split.eol}${split.body}`;

    return `${split.bom}---${split.eol}${normalizedYaml}${split.eol}---${split.eol}${bodyPart}`;
}

/**
 * プロパティ値文字列を通常テキストと Wikiリンクのトークン列に分割する
 * 対応形式: [[Target]], [[Target|Alias]], [[Target#Heading]], [[Target^Block]], [[Target#Heading^Block|Alias]]
 */
export function parsePropertyWikiLinks(value: string): PropertyValueToken[] {
    if (!value) return [];

    const tokens: PropertyValueToken[] = [];
    const regex = /\[\[([^\[\]]+?)\]\]/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(value)) !== null) {
        if (match.index > lastIndex) {
            tokens.push({ type: 'text', text: value.slice(lastIndex, match.index) });
        }

        const raw = match[0];
        const innerText = match[1];
        const pipeIndex = innerText.indexOf('|');
        const targetPart = (pipeIndex !== -1 ? innerText.slice(0, pipeIndex) : innerText).trim();
        const aliasPart = pipeIndex !== -1 ? innerText.slice(pipeIndex + 1).trim() : '';

        const linkMatch = targetPart.match(/^([^#\^]+?)(?:#([^#\^]*))?(?:\^([^#\^]+))?$/);
        const target = linkMatch ? linkMatch[1].trim() : '';

        if (!target) {
            tokens.push({ type: 'text', text: raw });
        } else {
            const heading = linkMatch && linkMatch[2] ? linkMatch[2].trim() : undefined;
            const blockId = linkMatch && linkMatch[3] ? linkMatch[3].trim() : undefined;
            const display = aliasPart || targetPart;

            tokens.push({
                type: 'wikilink',
                raw,
                target,
                ...(heading ? { heading } : {}),
                ...(blockId ? { blockId } : {}),
                display,
            });
        }

        lastIndex = regex.lastIndex;
    }

    if (lastIndex < value.length) {
        tokens.push({ type: 'text', text: value.slice(lastIndex) });
    }

    return tokens;
}

