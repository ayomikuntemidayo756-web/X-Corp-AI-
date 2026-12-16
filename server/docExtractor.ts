import zlib from 'zlib';

export interface ExtractedDocumentResult {
  supported: boolean;
  kind: 'docx' | 'xlsx' | 'pptx' | 'text' | 'pdf' | 'binary';
  text: string;
  charCount: number;
  wordCount: number;
  chunks: string[];
  note?: string;
}

interface ZipEntry {
  fileName: string;
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
}

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function parseZipEntries(buf: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  // Find End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return entries;

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let offset = buf.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < totalEntries && offset + 46 <= buf.length; idx++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const fileNameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const fileName = buf
      .subarray(offset + 46, offset + 46 + fileNameLen)
      .toString('utf-8');
    entries.push({
      fileName,
      compressionMethod,
      compressedSize,
      localHeaderOffset,
    });
    offset += 46 + fileNameLen + extraLen + commentLen;
  }

  return entries;
}

function readZipEntryBuffer(buf: Buffer, entry: ZipEntry): Buffer | null {
  const lh = entry.localHeaderOffset;
  if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) return null;
  const fileNameLen = buf.readUInt16LE(lh + 26);
  const extraLen = buf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + fileNameLen + extraLen;
  const dataEnd = Math.min(buf.length, dataStart + entry.compressedSize);
  if (dataStart > buf.length || dataEnd < dataStart) return null;

  const compressed = buf.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    return compressed;
  }
  if (entry.compressionMethod === 8) {
    try {
      return zlib.inflateRawSync(compressed);
    } catch {
      return null;
    }
  }
  return null;
}

function extractDocxText(buf: Buffer): string {
  const entries = parseZipEntries(buf);
  const docEntry = entries.find((e) => e.fileName === 'word/document.xml');
  if (!docEntry) return '';
  const xmlBuf = readZipEntryBuffer(buf, docEntry);
  if (!xmlBuf) return '';
  const xml = xmlBuf.toString('utf-8');
  return decodeXmlEntities(
    xml
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<w:br\/>/g, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractPptxText(buf: Buffer): string {
  const entries = parseZipEntries(buf);
  const slides = entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.fileName))
    .sort((a, b) => {
      const na = parseInt(a.fileName.match(/(\d+)/)?.[1] || '0', 10);
      const nb = parseInt(b.fileName.match(/(\d+)/)?.[1] || '0', 10);
      return na - nb;
    });
  if (slides.length === 0) return '';

  const parts: string[] = [];
  for (const slide of slides) {
    const xmlBuf = readZipEntryBuffer(buf, slide);
    if (!xmlBuf) continue;
    const num = slide.fileName.match(/(\d+)/)?.[1] || '?';
    const text = decodeXmlEntities(
      xmlBuf
        .toString('utf-8')
        .replace(/<\/a:p>/g, '\n')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s+/g, '\n')
      .trim();
    if (text) {
      parts.push(`[Slide ${num}]\n${text}`);
    }
  }
  return parts.join('\n\n');
}

function extractXlsxText(buf: Buffer): string {
  const entries = parseZipEntries(buf);
  const sharedStringsEntry = entries.find((e) => e.fileName === 'xl/sharedStrings.xml');
  const sharedStrings: string[] = [];
  if (sharedStringsEntry) {
    const ssBuf = readZipEntryBuffer(buf, sharedStringsEntry);
    if (ssBuf) {
      const ssXml = ssBuf.toString('utf-8');
      const siMatches = ssXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
      for (const si of siMatches) {
        const cleaned = decodeXmlEntities(si.replace(/<[^>]+>/g, '')).trim();
        sharedStrings.push(cleaned);
      }
    }
  }

  const sheets = entries
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.fileName))
    .sort((a, b) => a.fileName.localeCompare(b.fileName));
  if (sheets.length === 0) return '';

  const sheetOutputs: string[] = [];
  for (const sheet of sheets.slice(0, 6)) {
    const sheetBuf = readZipEntryBuffer(buf, sheet);
    if (!sheetBuf) continue;
    const sheetXml = sheetBuf.toString('utf-8');
    const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) ?? [];
    const rows: string[] = [];
    for (const rowXml of rowMatches.slice(0, 250)) {
      const cellMatches = rowXml.match(/<c\b[^>]*>[\s\S]*?<\/c>/g) ?? [];
      const vals: string[] = [];
      for (const cXml of cellMatches) {
        const isShared = /\bt=["']s["']/.test(cXml);
        const isInline = /\bt=["']inlineStr["']/.test(cXml);
        const vMatch = cXml.match(/<v>([\s\S]*?)<\/v>/);
        const tMatch = cXml.match(/<t[^>]*>([\s\S]*?)<\/t>/);
        if (isShared && vMatch) {
          const idx = parseInt(vMatch[1], 10);
          vals.push(sharedStrings[idx] ?? '');
        } else if (isInline && tMatch) {
          vals.push(decodeXmlEntities(tMatch[1]));
        } else if (vMatch) {
          vals.push(decodeXmlEntities(vMatch[1]));
        }
      }
      if (vals.some(Boolean)) {
        rows.push(vals.join(' | '));
      }
    }
    if (rows.length > 0) {
      sheetOutputs.push(`[${pathLabel(sheet.fileName)}]\n${rows.join('\n')}`);
    }
  }
  return sheetOutputs.join('\n\n');
}

function pathLabel(fileName: string): string {
  const parts = fileName.split('/');
  return parts[parts.length - 1] || fileName;
}

export function chunkDocumentText(text: string, chunkSize = 12000, maxChunks = 6): string[] {
  if (!text) return [];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < text.length && chunks.length < maxChunks) {
    let end = Math.min(text.length, cursor + chunkSize);
    if (end < text.length) {
      const nl = text.lastIndexOf('\n', end);
      if (nl > cursor + chunkSize * 0.6) end = nl;
    }
    chunks.push(text.slice(cursor, end).trim());
    cursor = end;
  }
  return chunks.filter(Boolean);
}

export function extractDocumentContent(
  buffer: Buffer,
  mimeType: string,
  fileNameHint = ''
): ExtractedDocumentResult {
  const cleanMime = mimeType.split(';')[0].trim().toLowerCase();
  const hintLower = fileNameHint.trim().toLowerCase();

  const isDocx =
    cleanMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    hintLower.endsWith('.docx');
  const isXlsx =
    cleanMime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    hintLower.endsWith('.xlsx');
  const isPptx =
    cleanMime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    hintLower.endsWith('.pptx');
  const isPdf = cleanMime === 'application/pdf' || hintLower.endsWith('.pdf');
  const isText =
    cleanMime.startsWith('text/') ||
    ['application/json', 'application/xml', 'application/javascript', 'application/csv'].includes(
      cleanMime
    ) ||
    /\.(txt|md|csv|json|xml|log|js|ts|tsx|jsx|py|html|htm|css|yaml|yml|ini|env)$/i.test(
      hintLower
    );

  if (isDocx) {
    const text = extractDocxText(buffer);
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    return {
      supported: Boolean(text),
      kind: 'docx',
      text,
      charCount: text.length,
      wordCount: words,
      chunks: chunkDocumentText(text),
      note: text ? undefined : 'DOCX file contained no extractable body paragraphs.',
    };
  }

  if (isXlsx) {
    const text = extractXlsxText(buffer);
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    return {
      supported: Boolean(text),
      kind: 'xlsx',
      text,
      charCount: text.length,
      wordCount: words,
      chunks: chunkDocumentText(text),
      note: text ? undefined : 'XLSX workbook contained no readable worksheet cells.',
    };
  }

  if (isPptx) {
    const text = extractPptxText(buffer);
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    return {
      supported: Boolean(text),
      kind: 'pptx',
      text,
      charCount: text.length,
      wordCount: words,
      chunks: chunkDocumentText(text),
      note: text ? undefined : 'PPTX presentation contained no readable slide text.',
    };
  }

  if (isText) {
    const text = buffer.toString('utf-8').trim();
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    return {
      supported: Boolean(text),
      kind: 'text',
      text,
      charCount: text.length,
      wordCount: words,
      chunks: chunkDocumentText(text),
    };
  }

  if (isPdf) {
    return {
      supported: true,
      kind: 'pdf',
      text: '',
      charCount: 0,
      wordCount: 0,
      chunks: [],
      note: 'PDF binary handled via Gemini multimodal document understanding.',
    };
  }

  return {
    supported: false,
    kind: 'binary',
    text: '',
    charCount: 0,
    wordCount: 0,
    chunks: [],
    note: `Unsupported document format (${cleanMime || hintLower || 'unknown'}). Supported documents: PDF, DOCX, XLSX, PPTX, TXT, CSV, JSON, MD, XML, HTML.`,
  };
}
