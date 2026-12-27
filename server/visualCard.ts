import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { formatTextForWhatsApp } from './whatsappFormat.ts';

export interface AnswerCardInput {
  title: string;
  answer: string;
  steps: string[];
  tip?: string;
}

function resolveFont(candidates: string[]): string | null {
  for (const fontPath of candidates) {
    if (fs.existsSync(fontPath)) return fontPath;
  }
  return null;
}

const REGULAR_FONT = resolveFont([
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
]);

const BOLD_FONT = resolveFont([
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
]);

function fontArgs(bold: boolean): string[] {
  const chosen = bold ? BOLD_FONT ?? REGULAR_FONT : REGULAR_FONT ?? BOLD_FONT;
  return chosen ? ['-font', chosen] : [];
}

function escapeAnnotate(text: string): string {
  const cleaned = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').replace(/%/g, '%%');
  return cleaned.startsWith('@') ? ` ${cleaned}` : cleaned;
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if ((current + ' ' + w).length <= maxChars) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Renders a crisp visual PNG solution/study card locally via ImageMagick `convert`.
 * Uses argument-array execFile (no shell interpolation) and cleans up temp files immediately.
 */
export async function renderAnswerCardPng(input: AnswerCardInput): Promise<Buffer | null> {
  const title = formatTextForWhatsApp(input.title || 'Answer').replace(/\*/g, '').slice(0, 60);
  const answerLines = wrapText(formatTextForWhatsApp(input.answer).replace(/\*/g, ''), 30).slice(0, 3);
  const stepLines: string[] = [];
  for (const rawStep of input.steps.slice(0, 5)) {
    const cleanStep = formatTextForWhatsApp(rawStep).replace(/\*/g, '').trim();
    if (!cleanStep) continue;
    const wrapped = wrapText(`• ${cleanStep}`, 42).slice(0, 2);
    stepLines.push(...wrapped);
  }
  const tipLines = input.tip
    ? wrapText(`Tip: ${formatTextForWhatsApp(input.tip).replace(/\*/g, '')}`, 44).slice(0, 2)
    : [];

  const width = 960;
  const padX = 56;
  const headerH = 92;
  const answerH = Math.max(76, answerLines.length * 52 + 24);
  const stepsH = stepLines.length > 0 ? stepLines.length * 38 + 44 : 0;
  const tipH = tipLines.length > 0 ? tipLines.length * 32 + 34 : 0;
  const height = Math.max(360, headerH + answerH + stepsH + tipH + 86);

  const tmpPath = path.join(os.tmpdir(), `xcorp-card-${Date.now()}-${Math.random().toString(16).slice(2)}.png`);

  const args: string[] = [
    '-size',
    `${width}x${height}`,
    'xc:#08101D',
    // Card background panel
    '-fill',
    '#0E1829',
    '-stroke',
    '#1E3A5F',
    '-strokewidth',
    '2',
    '-draw',
    `roundrectangle 24,24 ${width - 24},${height - 24} 24,24`,
    // Accent bar
    '-stroke',
    'none',
    '-fill',
    '#5FF7CE',
    '-draw',
    `roundrectangle ${padX},52 ${padX + 64},58 3,3`,
  ];

  // Title
  args.push(
    ...fontArgs(true),
    '-fill',
    '#5FF7CE',
    '-pointsize',
    '22',
    '-annotate',
    `+${padX}+92`,
    escapeAnnotate(title.toUpperCase())
  );

  // Answer highlight
  let y = 148;
  for (const line of answerLines) {
    args.push(
      ...fontArgs(true),
      '-fill',
      '#FFFFFF',
      '-pointsize',
      '40',
      '-annotate',
      `+${padX}+${y}`,
      escapeAnnotate(line)
    );
    y += 52;
  }

  // Divider
  if (stepLines.length > 0) {
    args.push(
      '-stroke',
      '#1F2E46',
      '-strokewidth',
      '2',
      '-draw',
      `line ${padX},${y - 12} ${width - padX},${y - 12}`,
      '-stroke',
      'none'
    );
    y += 28;
    for (const line of stepLines) {
      args.push(
        ...fontArgs(false),
        '-fill',
        '#D7E2F0',
        '-pointsize',
        '26',
        '-annotate',
        `+${padX}+${y}`,
        escapeAnnotate(line)
      );
      y += 38;
    }
  }

  // Tip box
  if (tipLines.length > 0) {
    const boxTop = y + 8;
    const boxBottom = boxTop + tipLines.length * 32 + 24;
    args.push(
      '-fill',
      '#112829',
      '-stroke',
      '#246A63',
      '-strokewidth',
      '1',
      '-draw',
      `roundrectangle ${padX},${boxTop} ${width - padX},${boxBottom} 14,14`,
      '-stroke',
      'none'
    );
    let ty = boxTop + 34;
    for (const line of tipLines) {
      args.push(
        ...fontArgs(false),
        '-fill',
        '#8FFBE0',
        '-pointsize',
        '22',
        '-annotate',
        `+${padX + 20}+${ty}`,
        escapeAnnotate(line)
      );
      ty += 32;
    }
  }

  // Subtle footer branding
  args.push(
    ...fontArgs(true),
    '-fill',
    '#64748B',
    '-pointsize',
    '18',
    '-annotate',
    `+${padX}+${height - 44}`,
    'X-Corp AI'
  );

  args.push(tmpPath);

  return new Promise((resolve) => {
    execFile('convert', args, { timeout: 8000 }, (err) => {
      if (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
        resolve(null);
        return;
      }
      try {
        const buf = fs.readFileSync(tmpPath);
        fs.unlinkSync(tmpPath);
        resolve(buf);
      } catch {
        resolve(null);
      }
    });
  });
}
