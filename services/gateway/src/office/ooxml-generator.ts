import JSZip from "jszip";
import { OFFICE_INGEST_MAX_TEXT_BYTES, OfficeActionError } from "./office-types.js";

export type OfficeOutputFormat = "md" | "docx" | "xlsx" | "pptx";

export interface CompiledOfficeDocument {
  buffer: Buffer;
  ext: "docx" | "xlsx" | "pptx";
  formatNote?: string;
}

const MAX_DOCX_PARAGRAPHS = 2_000;
const MAX_DOCX_TABLES = 100;
const MAX_DOCX_TABLE_ROWS = 500;
const MAX_DOCX_TABLE_COLS = 30;

const MAX_XLSX_SHEETS = 20;
const MAX_XLSX_ROWS = 5_000;
const MAX_XLSX_COLS = 50;
const MAX_XLSX_CELL_CHARS = 8_000;

const MAX_PPTX_SLIDES = 60;
const MAX_PPTX_BULLETS_PER_SLIDE = 12;
const PPTX_SPLIT_CHUNK_SIZE = 8;
const PPTX_FALLBACK_LINES_PER_SLIDE = 6;

const ZIP_OPTIONS = {
  type: "nodebuffer" as const,
  compression: "DEFLATE" as const,
  compressionOptions: { level: 6 },
};

const XML_INVALID_CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** 剥离 XML 1.0 非法控制字符并执行完整实体转义，杜绝 XML 注入与文档损坏。 */
export function escapeXml(raw: string): string {
  return String(raw ?? "")
    .replace(XML_INVALID_CTRL_RE, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

function parseInlineRuns(line: string): InlineRun[] {
  const cleaned = line
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
  const runs: InlineRun[] = [];
  const pattern = /(\*\*([^*]+)\*\*|\*([^*]+)\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: cleaned.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      runs.push({ text: match[2], bold: true });
    } else if (match[3] !== undefined) {
      runs.push({ text: match[3], italic: true });
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < cleaned.length) {
    runs.push({ text: cleaned.slice(lastIndex) });
  }
  return runs.length > 0 ? runs : [{ text: "" }];
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?[\s:|-]+\|?$/.test(trimmed) && trimmed.includes("-") && trimmed.includes("|");
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => stripInlineMarkdown(cell.trim()));
}

type DocBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; text: string; quote?: boolean; bullet?: string }
  | { kind: "table"; rows: string[][]; title?: string };

function parseMarkdownBlocks(markdown: string): DocBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const blocks: DocBlock[] = [];
  let lastHeading: string | undefined;
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    if (!trimmed || /^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      i += 1;
      continue;
    }

    // 跳过代码块围栏标记，保留文本行
    if (trimmed.startsWith("```")) {
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        const codeLine = lines[i]!.trimEnd();
        if (codeLine.trim()) blocks.push({ kind: "paragraph", text: codeLine });
        i += 1;
      }
      if (i < lines.length) i += 1;
      continue;
    }

    // 标准 Markdown 表格
    if (
      trimmed.includes("|")
      && i + 1 < lines.length
      && isTableSeparatorLine(lines[i + 1]!)
    ) {
      const header = splitTableRow(rawLine).slice(0, MAX_DOCX_TABLE_COLS);
      const rows: string[][] = [header];
      i += 2;
      while (i < lines.length && lines[i]!.trim().includes("|") && rows.length < MAX_DOCX_TABLE_ROWS) {
        const row = splitTableRow(lines[i]!).slice(0, MAX_DOCX_TABLE_COLS);
        while (row.length < header.length) row.push("");
        rows.push(row);
        i += 1;
      }
      blocks.push({ kind: "table", rows, title: lastHeading });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1]!.length) as 1 | 2 | 3;
      const text = stripInlineMarkdown(headingMatch[2]!);
      lastHeading = text;
      blocks.push({ kind: "heading", level, text });
      i += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      blocks.push({ kind: "paragraph", text: trimmed.replace(/^>\s?/, ""), quote: true });
      i += 1;
      continue;
    }

    const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      blocks.push({ kind: "paragraph", text: ulMatch[1]!, bullet: "• " });
      i += 1;
      continue;
    }

    const olMatch = trimmed.match(/^(\d+)[.)]\s+(.+)$/);
    if (olMatch) {
      blocks.push({ kind: "paragraph", text: olMatch[2]!, bullet: `${olMatch[1]}. ` });
      i += 1;
      continue;
    }

    blocks.push({ kind: "paragraph", text: trimmed });
    i += 1;
  }

  return blocks;
}

function buildDocxStylesXml(): string {
  const cnFont = `<w:rFonts w:ascii="Microsoft YaHei" w:hAnsi="Microsoft YaHei" w:eastAsia="Microsoft YaHei" w:cs="PingFang SC"/>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>${cnFont}<w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="2C2A26"/></w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr><w:spacing w:after="120" w:line="320" w:lineRule="auto"/></w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr>${cnFont}<w:sz w:val="22"/><w:color w:val="2C2A26"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="280" w:after="140"/><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr>${cnFont}<w:b/><w:sz w:val="36"/><w:szCs w:val="36"/><w:color w:val="1F1D1A"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="220" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr>${cnFont}<w:b/><w:sz w:val="30"/><w:szCs w:val="30"/><w:color w:val="2C2A26"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr><w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr>
    <w:rPr>${cnFont}<w:b/><w:sz w:val="25"/><w:szCs w:val="25"/><w:color w:val="3E3A34"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Quote">
    <w:name w:val="Quote"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr>
      <w:pBdr><w:left w:val="single" w:sz="16" w:space="12" w:color="C9A87C"/></w:pBdr>
      <w:ind w:left="320"/>
      <w:shd w:val="clear" w:color="auto" w:fill="F7F4EE"/>
      <w:spacing w:before="80" w:after="120"/>
    </w:pPr>
    <w:rPr>${cnFont}<w:i/><w:color w:val="5C564E"/></w:rPr>
  </w:style>
</w:styles>`;
}

function renderDocxRuns(runs: InlineRun[]): string {
  return runs.map((run) => {
    const rPr = (run.bold || run.italic)
      ? `<w:rPr>${run.bold ? "<w:b/>" : ""}${run.italic ? "<w:i/>" : ""}</w:rPr>`
      : "";
    return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`;
  }).join("");
}

function renderDocxTable(rows: string[][]): string {
  const border = `<w:top w:val="single" w:sz="4" w:space="0" w:color="D5CFC5"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D5CFC5"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D5CFC5"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D5CFC5"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E5E0D7"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E5E0D7"/>`;
  const trs = rows.map((row, rowIdx) => {
    const tcs = row.map((cell) => {
      const shd = rowIdx === 0 ? `<w:shd w:val="clear" w:color="auto" w:fill="F2EFE9"/>` : "";
      const rPr = rowIdx === 0 ? `<w:rPr><w:b/></w:rPr>` : "";
      return `<w:tc><w:tcPr>${shd}<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(cell)}</w:t></w:r></w:p></w:tc>`;
    }).join("");
    return `<w:tr>${rowIdx === 0 ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${tcs}</w:tr>`;
  }).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>${trs}</w:tbl>`;
}

/** 将 Markdown 编译为合规 Word 文档（.docx），兼容 Word/WPS/LibreOffice 与 mammoth。 */
export async function compileMarkdownToDocx(title: string, markdown: string): Promise<CompiledOfficeDocument> {
  const blocks = parseMarkdownBlocks(markdown);
  const bodyParts: string[] = [];
  let paraCount = 0;
  let tableCount = 0;

  const hasH1 = blocks.some((b) => b.kind === "heading" && b.level === 1);
  if (!hasH1 && title.trim()) {
    bodyParts.push(`<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${renderDocxRuns([{ text: title.trim() }])}</w:p>`);
    paraCount += 1;
  }

  for (const block of blocks) {
    if (block.kind === "table") {
      if (tableCount >= MAX_DOCX_TABLES) continue;
      bodyParts.push(renderDocxTable(block.rows));
      tableCount += 1;
      continue;
    }
    if (paraCount >= MAX_DOCX_PARAGRAPHS) break;
    if (block.kind === "heading") {
      const style = block.level === 1 ? "Heading1" : block.level === 2 ? "Heading2" : "Heading3";
      bodyParts.push(`<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${renderDocxRuns([{ text: block.text }])}</w:p>`);
    } else if (block.quote) {
      bodyParts.push(`<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr>${renderDocxRuns(parseInlineRuns(block.text))}</w:p>`);
    } else {
      const runs = block.bullet
        ? [{ text: block.bullet }, ...parseInlineRuns(block.text)]
        : parseInlineRuns(block.text);
      bodyParts.push(`<w:p>${renderDocxRuns(runs)}</w:p>`);
    }
    paraCount += 1;
  }

  if (bodyParts.length === 0) {
    bodyParts.push(`<w:p><w:r><w:t xml:space="preserve">${escapeXml(title || "空白文档")}</w:t></w:r></w:p>`);
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParts.join("\n    ")}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("word/document.xml", documentXml);
  zip.file("word/styles.xml", buildDocxStylesXml());
  zip.file("word/_rels/document.xml.rels", docRelsXml);
  const buffer = await zip.generateAsync(ZIP_OPTIONS);
  return { buffer, ext: "docx" };
}

function sanitizeSheetName(raw: string | undefined, index: number, used: Set<string>): string {
  const cleaned = (raw || `数据表${index + 1}`)
    .replace(XML_INVALID_CTRL_RE, "")
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 28) || `数据表${index + 1}`;
  let candidate = cleaned;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${cleaned.slice(0, 25)}_${suffix}`;
    suffix += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function colIndexToLetter(index: number): string {
  let n = index + 1;
  let label = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

function isSafeNumericValue(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  // 前导 0 的长编号/手机号/身份证号等按文本存储，防止精度丢失或吃掉前导 0。
  if (/^0\d+/.test(s)) return false;
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return false;
  const num = Number(s);
  return Number.isFinite(num) && Math.abs(num) <= Number.MAX_SAFE_INTEGER;
}

function extractXlsxSheets(title: string, markdown: string): {
  sheets: Array<{ name: string; rows: string[][] }>;
  formatNote?: string;
} {
  const blocks = parseMarkdownBlocks(markdown);
  const usedNames = new Set<string>();
  const tableBlocks = blocks.filter((b): b is Extract<DocBlock, { kind: "table" }> => b.kind === "table");

  if (tableBlocks.length > 0) {
    const sheets = tableBlocks.slice(0, MAX_XLSX_SHEETS).map((tb, idx) => ({
      name: sanitizeSheetName(tb.title || (tableBlocks.length === 1 ? title : undefined), idx, usedNames),
      rows: tb.rows.slice(0, MAX_XLSX_ROWS).map((r) => r.slice(0, MAX_XLSX_COLS).map((c) => c.slice(0, MAX_XLSX_CELL_CHARS))),
    }));
    return { sheets };
  }

  // 降级 1：识别「键：值」结构生成两列明细表
  const kvRows: string[][] = [];
  const plainLines: string[] = [];
  for (const b of blocks) {
    if (b.kind === "paragraph") {
      const text = stripInlineMarkdown(b.text);
      if (!text) continue;
      plainLines.push(text);
      const kv = text.match(/^([^：:]{1,32})[：:]\s*(.+)$/);
      if (kv) kvRows.push([kv[1]!.trim(), kv[2]!.trim()]);
    } else if (b.kind === "heading" && b.text.trim()) {
      plainLines.push(b.text.trim());
    }
  }

  if (kvRows.length >= 2) {
    return {
      sheets: [{
        name: sanitizeSheetName(title || "条目明细", 0, usedNames),
        rows: [["项目", "内容"], ...kvRows.slice(0, MAX_XLSX_ROWS - 1)],
      }],
      formatNote: "正文未检测到标准表格，已按条目整理为表格",
    };
  }

  // 降级 2：单列条目表
  const fallbackRows = plainLines.length > 0
    ? plainLines.slice(0, MAX_XLSX_ROWS - 1).map((line, idx) => [String(idx + 1), line.slice(0, MAX_XLSX_CELL_CHARS)])
    : [["1", (title || "空白内容").slice(0, MAX_XLSX_CELL_CHARS)]];
  return {
    sheets: [{
      name: sanitizeSheetName(title || "条目清单", 0, usedNames),
      rows: [["序号", "内容"], ...fallbackRows],
    }],
    formatNote: "正文未检测到标准表格，已按条目整理为表格",
  };
}

/** 将 Markdown 编译为合规 Excel 工作簿（.xlsx），严格对齐 PreviewRenderEngine 解析器。 */
export async function compileMarkdownToXlsx(title: string, markdown: string): Promise<CompiledOfficeDocument> {
  const { sheets, formatNote } = extractXlsxSheets(title, markdown);
  const sharedStrings: string[] = [];
  const sharedMap = new Map<string, number>();

  const internString = (text: string): number => {
    const existing = sharedMap.get(text);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(text);
    sharedMap.set(text, idx);
    return idx;
  };

  const zip = new JSZip();

  for (let sIdx = 0; sIdx < sheets.length; sIdx += 1) {
    const sheet = sheets[sIdx]!;
    const colCount = sheet.rows.reduce((max, row) => Math.max(max, row.length), 1);
    const colWidths = new Array<number>(colCount).fill(12);
    for (const row of sheet.rows.slice(0, 200)) {
      for (let c = 0; c < row.length; c += 1) {
        const len = Buffer.byteLength(row[c] ?? "", "utf8");
        colWidths[c] = Math.min(48, Math.max(colWidths[c]!, Math.ceil(len * 0.8) + 4));
      }
    }
    const colsXml = colWidths
      .map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`)
      .join("");

    const rowsXml = sheet.rows.map((row, rIdx) => {
      const cellsXml = row.map((rawVal, cIdx) => {
        const ref = `${colIndexToLetter(cIdx)}${rIdx + 1}`;
        const styleAttr = rIdx === 0 ? ` s="1"` : ` s="0"`;
        if (rIdx > 0 && isSafeNumericValue(rawVal)) {
          return `<c r="${ref}"${styleAttr}><v>${Number(rawVal.trim())}</v></c>`;
        }
        const ssIdx = internString(rawVal);
        return `<c r="${ref}" t="s"${styleAttr}><v>${ssIdx}</v></c>`;
      }).join("");
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    }).join("");

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
    zip.file(`xl/worksheets/sheet${sIdx + 1}.xml`, sheetXml);
  }

  const ssItems = sharedStrings.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join("");
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${ssItems}</sst>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Microsoft YaHei"/><color rgb="FF2C2A26"/></font>
    <font><b/><sz val="11"/><name val="Microsoft YaHei"/><color rgb="FF1F1D1A"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF2EFE9"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE0DAD0"/></left>
      <right style="thin"><color rgb="FFE0DAD0"/></right>
      <top style="thin"><color rgb="FFE0DAD0"/></top>
      <bottom style="thin"><color rgb="FFD5CFC5"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`;

  const sheetEntries = sheets
    .map((s, idx) => `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`)
    .join("");
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetEntries}</sheets>
</workbook>`;

  const wbRels = [
    ...sheets.map((_, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`),
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`,
  ].join("");
  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels}</Relationships>`;

  const sheetOverrides = sheets
    .map((_, idx) => `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("");
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  ${sheetOverrides}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("xl/workbook.xml", workbookXml);
  zip.file("xl/_rels/workbook.xml.rels", workbookRelsXml);
  zip.file("xl/styles.xml", stylesXml);
  zip.file("xl/sharedStrings.xml", sharedStringsXml);

  const buffer = await zip.generateAsync(ZIP_OPTIONS);
  return { buffer, ext: "xlsx", ...(formatNote ? { formatNote } : {}) };
}

interface SlideSpec {
  title: string;
  bullets: string[];
  isCover?: boolean;
}

function splitMarkdownIntoSlides(title: string, markdown: string): SlideSpec[] {
  const lines = markdown.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const contentSlides: SlideSpec[] = [];
  let coverTitle = title.trim();
  let current: SlideSpec | undefined;

  const pushCurrent = () => {
    if (!current) return;
    if (current.bullets.length <= MAX_PPTX_BULLETS_PER_SLIDE) {
      contentSlides.push(current);
      current = undefined;
      return;
    }
    for (let i = 0; i < current.bullets.length; i += PPTX_SPLIT_CHUNK_SIZE) {
      const partIdx = Math.floor(i / PPTX_SPLIT_CHUNK_SIZE) + 1;
      contentSlides.push({
        title: partIdx === 1 ? current.title : `${current.title}（${partIdx}）`,
        bullets: current.bullets.slice(i, i + PPTX_SPLIT_CHUNK_SIZE),
      });
    }
    current = undefined;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^---+$/.test(trimmed)) {
      pushCurrent();
      continue;
    }
    const h1 = trimmed.match(/^#\s+(.+)$/);
    if (h1) {
      coverTitle = stripInlineMarkdown(h1[1]!);
      continue;
    }
    const h2 = trimmed.match(/^#{2,3}\s+(.+)$/);
    if (h2) {
      pushCurrent();
      current = { title: stripInlineMarkdown(h2[1]!), bullets: [] };
      continue;
    }
    const cleaned = stripInlineMarkdown(trimmed.replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, "").replace(/^>\s?/, ""));
    if (!cleaned || isTableSeparatorLine(trimmed)) continue;
    if (!current) {
      current = { title: coverTitle || "核心要点", bullets: [] };
    }
    current.bullets.push(cleaned.slice(0, 240));
  }
  pushCurrent();

  // 无 ## / --- 分节且只有单个长页时，按每 6 条自动分页
  if (contentSlides.length === 1 && contentSlides[0]!.bullets.length > PPTX_FALLBACK_LINES_PER_SLIDE) {
    const single = contentSlides.pop()!;
    for (let i = 0; i < single.bullets.length; i += PPTX_FALLBACK_LINES_PER_SLIDE) {
      const idx = Math.floor(i / PPTX_FALLBACK_LINES_PER_SLIDE) + 1;
      contentSlides.push({
        title: idx === 1 ? single.title : `${single.title}（第 ${idx} 部分）`,
        bullets: single.bullets.slice(i, i + PPTX_FALLBACK_LINES_PER_SLIDE),
      });
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const cover: SlideSpec = {
    title: coverTitle || "演示汇报",
    bullets: [`汇报生成日期：${today}`, "由 rCodex 办公工作台整理生成"],
    isCover: true,
  };
  return [cover, ...contentSlides].slice(0, MAX_PPTX_SLIDES);
}

function buildPptSlideXml(slide: SlideSpec): string {
  // 严格保证第一个 <a:p> 为页标题，后续 <a:p> 为正文要点，精准匹配 parsePptSlides。
  const titleFontSz = slide.isCover ? 4000 : 2600;
  const bodyFontSz = slide.isCover ? 1800 : 1600;
  const titleBox = `<p:sp>
      <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
      <p:spPr>
        <a:xfrm><a:off x="685800" y="${slide.isCover ? 2200000 : 457200}"/><a:ext cx="10820400" cy="${slide.isCover ? 1400000 : 914400}"/></a:xfrm>
        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
      </p:spPr>
      <p:txBody>
        <a:bodyPr wrap="square"/>
        <a:lstStyle/>
        <a:p>
          <a:pPr algn="${slide.isCover ? "ctr" : "l"}"/>
          <a:r>
            <a:rPr lang="zh-CN" sz="${titleFontSz}" b="1"><a:solidFill><a:srgbClr val="1F1D1A"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr>
            <a:t>${escapeXml(slide.title)}</a:t>
          </a:r>
        </a:p>
      </p:txBody>
    </p:sp>`;

  const bulletParagraphs = slide.bullets
    .map((line) => `<a:p>
          <a:pPr algn="${slide.isCover ? "ctr" : "l"}" spcAft="120000"/>
          <a:r>
            <a:rPr lang="zh-CN" sz="${bodyFontSz}"><a:solidFill><a:srgbClr val="4A453E"/></a:solidFill><a:ea typeface="Microsoft YaHei"/></a:rPr>
            <a:t>${escapeXml(slide.isCover ? line : `• ${line}`)}</a:t>
          </a:r>
        </a:p>`)
    .join("\n        ");

  const bodyBox = bulletParagraphs
    ? `<p:sp>
      <p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
      <p:spPr>
        <a:xfrm><a:off x="685800" y="${slide.isCover ? 3800000 : 1550000}"/><a:ext cx="10820400" cy="${slide.isCover ? 1600000 : 4800000}"/></a:xfrm>
        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
      </p:spPr>
      <p:txBody>
        <a:bodyPr wrap="square"/>
        <a:lstStyle/>
        ${bulletParagraphs}
      </p:txBody>
    </p:sp>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="FAF8F4"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${titleBox}
      ${bodyBox}
    </p:spTree>
  </p:cSld>
</p:sld>`;
}

/** 将 Markdown 编译为 16:9 标准宽屏演示文稿（.pptx），精准兼容 parsePptSlides。 */
export async function compileMarkdownToPptx(title: string, markdown: string): Promise<CompiledOfficeDocument> {
  const slides = splitMarkdownIntoSlides(title, markdown);
  const zip = new JSZip();

  const slideRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;

  for (let i = 0; i < slides.length; i += 1) {
    zip.file(`ppt/slides/slide${i + 1}.xml`, buildPptSlideXml(slides[i]!));
    zip.file(`ppt/slides/_rels/slide${i + 1}.xml.rels`, slideRelsXml);
  }

  const sldIds = slides
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`)
    .join("");
  const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIds}</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;

  const presRels = [
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>`,
    ...slides.map((_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`),
    `<Relationship Id="rId${slides.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>`,
  ].join("");
  const presentationRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels}</Relationships>`;

  const slideLayoutXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`;
  const slideLayoutRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

  const slideMasterXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`;
  const slideMasterRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

  const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="rCodexWarm">
  <a:themeElements>
    <a:clrScheme name="rCodexWarm">
      <a:dk1><a:srgbClr val="1F1D1A"/></a:dk1><a:lt1><a:srgbClr val="FAF8F4"/></a:lt1>
      <a:dk2><a:srgbClr val="4A453E"/></a:dk2><a:lt2><a:srgbClr val="F2EFE9"/></a:lt2>
      <a:accent1><a:srgbClr val="B8894B"/></a:accent1><a:accent2><a:srgbClr val="6F8A7C"/></a:accent2>
      <a:accent3><a:srgbClr val="7A8CA8"/></a:accent3><a:accent4><a:srgbClr val="C47E6A"/></a:accent4>
      <a:accent5><a:srgbClr val="8E7FA8"/></a:accent5><a:accent6><a:srgbClr val="5B6E68"/></a:accent6>
      <a:hlink><a:srgbClr val="3F6BA8"/></a:hlink><a:folHlink><a:srgbClr val="6C5A8A"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="rCodexCn">
      <a:majorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="PingFang SC"/></a:majorFont>
      <a:minorFont><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="PingFang SC"/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="rCodexFmt"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`;

  const slideOverrides = slides
    .map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`)
    .join("");
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideOverrides}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;

  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("ppt/presentation.xml", presentationXml);
  zip.file("ppt/_rels/presentation.xml.rels", presentationRelsXml);
  zip.file("ppt/slideLayouts/slideLayout1.xml", slideLayoutXml);
  zip.file("ppt/slideLayouts/_rels/slideLayout1.xml.rels", slideLayoutRelsXml);
  zip.file("ppt/slideMasters/slideMaster1.xml", slideMasterXml);
  zip.file("ppt/slideMasters/_rels/slideMaster1.xml.rels", slideMasterRelsXml);
  zip.file("ppt/theme/theme1.xml", themeXml);

  const buffer = await zip.generateAsync(ZIP_OPTIONS);
  return { buffer, ext: "pptx" };
}

/** 统一编译入口（仅允许 docx / xlsx / pptx，原始文本上限 2 MB）。 */
export async function compileOfficeDocument(
  format: "docx" | "xlsx" | "pptx",
  title: string,
  contentText: string,
): Promise<CompiledOfficeDocument> {
  if (Buffer.byteLength(contentText, "utf8") > OFFICE_INGEST_MAX_TEXT_BYTES) {
    throw new OfficeActionError({
      statusCode: 413,
      errorCode: "DELIVERABLE_TOO_LARGE",
      userMessage: "文本归档超出 2 MB 上限。",
      retryable: false,
    });
  }
  try {
    if (format === "docx") return await compileMarkdownToDocx(title, contentText);
    if (format === "xlsx") return await compileMarkdownToXlsx(title, contentText);
    return await compileMarkdownToPptx(title, contentText);
  } catch (error) {
    if (error instanceof OfficeActionError) throw error;
    throw new OfficeActionError({
      statusCode: 422,
      errorCode: "DELIVERABLE_COMPILE_FAILED",
      userMessage: "文档转换未成功，您可先保存为轻量文本。",
      retryable: false,
    });
  }
}
