import {
  Camera,
  FileStack,
  Type,
  Layers,
  Scissors,
  LayoutGrid,
  Trash2,
  PenTool,
  Stamp,
  Hash,
  FileCode,
  Image as ImageIcon,
  Minimize2,
  BookOpen,
  Lock,
  Unlock,
  FileType2,
  FilePen,
  FileText,
  ScanSearch,
  ScanText,
  IdCard,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/** Top-level screens of the app */
export type ActiveTab =
  | 'hub'
  | 'alltools'
  | 'saved'
  | 'settings'
  | 'scan'
  | 'resize'
  | 'merge'
  | 'split'
  | 'pdf2img'
  | 'img2pdf'
  | 'tools'
  | 'sign'
  | 'text2pdf'
  | 'reader'
  | 'protect'
  | 'unlock'
  | 'pdf2text'
  | 'ocrpdf'
  | 'ocr'
  | 'idcard'
  | 'editpdf'
  | 'docedit';

/** Section screens of the bottom navigation bar (Scan opens full-screen like a tool) */
export const MAIN_TABS: ActiveTab[] = ['hub', 'alltools', 'saved', 'settings'];

export type PdfSubTool = 'watermark' | 'numbering' | 'organize' | 'metadata' | 'remove';

export interface AppRoute {
  tab: ActiveTab;
  sub?: PdfSubTool;
}

export type ToolGroup = 'create' | 'organize' | 'edit' | 'security' | 'convert';

export type ToolColor = 'blue' | 'emerald' | 'sky' | 'indigo' | 'cyan' | 'violet' | 'rose' | 'purple' | 'amber' | 'teal' | 'orange' | 'slate';

export interface ToolDefinition {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  group: ToolGroup;
  color: ToolColor;
  route: AppRoute;
  keywords: string;
}

export const TOOL_GROUPS: { id: ToolGroup; title: string; subtitle: string }[] = [
  { id: 'create', title: 'Scan & Create', subtitle: 'Make new PDFs from paper, photos or text' },
  { id: 'organize', title: 'Organize PDF', subtitle: 'Combine, split and rearrange pages' },
  { id: 'edit', title: 'Edit & Sign PDF', subtitle: 'Sign, stamp and annotate documents' },
  { id: 'security', title: 'Security', subtitle: 'Lock PDFs with a password or remove one' },
  { id: 'convert', title: 'Read, OCR & Convert', subtitle: 'Change formats and shrink file size' },
];

export const TOOLS: ToolDefinition[] = [
  {
    id: 'scan',
    title: 'Scan Document',
    description: 'Use the camera to scan paper with auto edge crop and clean filters',
    icon: Camera,
    group: 'create',
    color: 'blue',
    route: { tab: 'scan' },
    keywords: 'camera scanner photo paper receipt capture',
  },
  {
    id: 'docedit',
    title: 'Word Editor',
    description: 'Edit Word files, or turn PDFs, scans and photos into editable documents',
    icon: FileText,
    group: 'create',
    color: 'blue',
    route: { tab: 'docedit' },
    keywords: 'word docx doc edit editor write ocr scan photo to text convert pdf to word ai',
  },
  {
    id: 'img2pdf',
    title: 'Images to PDF',
    description: 'Turn photos into PDFs with filters, crop, compression, OCR & password lock',
    icon: FileStack,
    group: 'create',
    color: 'emerald',
    route: { tab: 'img2pdf' },
    keywords: 'jpg png photo picture gallery convert filter compress ocr password',
  },
  {
    id: 'idcard',
    title: 'ID Card & Layout',
    description: 'Put front & back ID cards on one A4 page, or print 2/4 PDF pages per sheet',
    icon: IdCard,
    group: 'create',
    color: 'indigo',
    route: { tab: 'idcard' },
    keywords: 'id card aadhaar pan front back kyc nup 2up 4up handout print layout',
  },
  {
    id: 'text2pdf',
    title: 'Text to PDF',
    description: 'Write notes or letters, or open a .txt file, and save as PDF',
    icon: Type,
    group: 'create',
    color: 'teal',
    route: { tab: 'text2pdf' },
    keywords: 'notes letter write type txt document word',
  },
  {
    id: 'merge',
    title: 'Merge PDF',
    description: 'Join two or more PDFs into one file in any order',
    icon: Layers,
    group: 'organize',
    color: 'indigo',
    route: { tab: 'merge' },
    keywords: 'combine join append',
  },
  {
    id: 'split',
    title: 'Split PDF',
    description: 'Extract selected pages or ranges into a new PDF',
    icon: Scissors,
    group: 'organize',
    color: 'cyan',
    route: { tab: 'split' },
    keywords: 'extract pages range separate',
  },
  {
    id: 'organize',
    title: 'Organize Pages',
    description: 'Reorder, rotate, duplicate or delete pages visually',
    icon: LayoutGrid,
    group: 'organize',
    color: 'violet',
    route: { tab: 'tools', sub: 'organize' },
    keywords: 'reorder rotate sort arrange duplicate',
  },
  {
    id: 'remove',
    title: 'Delete Pages',
    description: 'Remove unwanted pages by number or range',
    icon: Trash2,
    group: 'organize',
    color: 'orange',
    route: { tab: 'tools', sub: 'remove' },
    keywords: 'remove trim delete pages',
  },
  {
    id: 'editpdf',
    title: 'Edit PDF',
    description: 'Change or add text and erase parts — even on scanned PDFs',
    icon: FilePen,
    group: 'edit',
    color: 'indigo',
    route: { tab: 'editpdf' },
    keywords: 'edit change text modify correct fix typo whiteout erase scanned ocr ai',
  },
  {
    id: 'sign',
    title: 'Sign PDF',
    description: 'Draw or type your signature and place it on any page',
    icon: PenTool,
    group: 'edit',
    color: 'rose',
    route: { tab: 'sign' },
    keywords: 'signature esign autograph initials date fill',
  },
  {
    id: 'watermark',
    title: 'Add Watermark',
    description: 'Stamp CONFIDENTIAL, DRAFT or custom text on every page',
    icon: Stamp,
    group: 'edit',
    color: 'purple',
    route: { tab: 'tools', sub: 'watermark' },
    keywords: 'stamp confidential draft text overlay',
  },
  {
    id: 'numbering',
    title: 'Page Numbers',
    description: 'Add page numbers in the header or footer',
    icon: Hash,
    group: 'edit',
    color: 'indigo',
    route: { tab: 'tools', sub: 'numbering' },
    keywords: 'numbering footer header count',
  },
  {
    id: 'metadata',
    title: 'Edit Properties',
    description: 'Change the title, author, subject and keywords',
    icon: FileCode,
    group: 'edit',
    color: 'slate',
    route: { tab: 'tools', sub: 'metadata' },
    keywords: 'metadata title author info properties',
  },
  {
    id: 'protect',
    title: 'Protect PDF',
    description: 'Add a password so only people you trust can open it',
    icon: Lock,
    group: 'security',
    color: 'amber',
    route: { tab: 'protect' },
    keywords: 'password lock encrypt secure protect',
  },
  {
    id: 'unlock',
    title: 'Unlock PDF',
    description: 'Remove the password from a PDF you can open',
    icon: Unlock,
    group: 'security',
    color: 'emerald',
    route: { tab: 'unlock' },
    keywords: 'password remove decrypt unlock open',
  },
  {
    id: 'reader',
    title: 'PDF Reader',
    description: 'Open any PDF from your phone to read, zoom and jump to pages',
    icon: BookOpen,
    group: 'convert',
    color: 'sky',
    route: { tab: 'reader' },
    keywords: 'open view read viewer',
  },
  {
    id: 'pdf2text',
    title: 'PDF to Text',
    description: 'Copy all the text out of a PDF to edit or share',
    icon: FileType2,
    group: 'convert',
    color: 'cyan',
    route: { tab: 'pdf2text' },
    keywords: 'text copy extract words txt ocr',
  },
  {
    id: 'ocr',
    title: 'OCR Text Scanner',
    description: 'Extract editable text from photos or PDFs with confidence review & .docx export',
    icon: ScanText,
    group: 'convert',
    color: 'cyan',
    route: { tab: 'ocr' },
    keywords: 'ocr image to text photo scan recognize extract copy docx hindi english',
  },
  {
    id: 'ocrpdf',
    title: 'Searchable PDF',
    description: 'Make scanned PDFs or photos searchable and copyable with offline OCR',
    icon: ScanSearch,
    group: 'convert',
    color: 'teal',
    route: { tab: 'ocrpdf' },
    keywords: 'ocr searchable scan text layer recognize find copy select',
  },
  {
    id: 'pdf2img',
    title: 'PDF to Images',
    description: 'Save every page as a sharp JPG or PNG picture',
    icon: ImageIcon,
    group: 'convert',
    color: 'sky',
    route: { tab: 'pdf2img' },
    keywords: 'jpg png export picture convert',
  },
  {
    id: 'resize',
    title: 'Compress & Resize',
    description: 'Shrink PDFs or photos to an exact KB size or ID-photo dimension',
    icon: Minimize2,
    group: 'convert',
    color: 'amber',
    route: { tab: 'resize' },
    keywords: 'compress reduce size kb shrink passport photo resize',
  },
];

export function getToolById(id: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.id === id);
}

/** Find the registry entry that corresponds to a route (used for titles & recents) */
export function getToolForRoute(route: AppRoute): ToolDefinition | undefined {
  return TOOLS.find((t) => t.route.tab === route.tab && t.route.sub === route.sub)
    || TOOLS.find((t) => t.route.tab === route.tab);
}

/** Static Tailwind class sets per tool color (kept literal so Tailwind can detect them) */
export const TOOL_COLOR_CLASSES: Record<ToolColor, { tile: string; text: string }> = {
  blue: { tile: 'bg-blue-500/12 text-blue-400 border-blue-500/25', text: 'text-blue-400' },
  emerald: { tile: 'bg-emerald-500/12 text-emerald-400 border-emerald-500/25', text: 'text-emerald-400' },
  sky: { tile: 'bg-sky-500/12 text-sky-400 border-sky-500/25', text: 'text-sky-400' },
  indigo: { tile: 'bg-indigo-500/12 text-indigo-400 border-indigo-500/25', text: 'text-indigo-400' },
  cyan: { tile: 'bg-cyan-500/12 text-cyan-400 border-cyan-500/25', text: 'text-cyan-400' },
  violet: { tile: 'bg-violet-500/12 text-violet-400 border-violet-500/25', text: 'text-violet-400' },
  rose: { tile: 'bg-rose-500/12 text-rose-400 border-rose-500/25', text: 'text-rose-400' },
  purple: { tile: 'bg-purple-500/12 text-purple-400 border-purple-500/25', text: 'text-purple-400' },
  amber: { tile: 'bg-amber-500/12 text-amber-400 border-amber-500/25', text: 'text-amber-400' },
  teal: { tile: 'bg-teal-500/12 text-teal-400 border-teal-500/25', text: 'text-teal-400' },
  orange: { tile: 'bg-orange-500/12 text-orange-400 border-orange-500/25', text: 'text-orange-400' },
  slate: { tile: 'bg-slate-500/12 text-slate-300 border-slate-500/25', text: 'text-slate-300' },
};
