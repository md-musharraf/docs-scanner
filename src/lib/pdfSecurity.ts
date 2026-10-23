import { PDFDocument } from '@cantoo/pdf-lib';
import { logger } from '../core/logger';

export interface ProtectOptions {
  userPassword: string;
  /** Password for full access; random (nobody can lift the restrictions) when not given */
  ownerPassword?: string;
  allowPrinting: boolean;
  allowCopying: boolean;
  allowEditing: boolean;
}

/** Returns true when the PDF has an /Encrypt dictionary */
export async function isPdfEncrypted(bytes: ArrayBuffer | Uint8Array): Promise<boolean> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.isEncrypted;
  } catch {
    return false;
  }
}

const randomPassword = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Lock a PDF with a password (AES-256). Anyone opening it must enter the password.
 */
export async function protectPDF(bytes: ArrayBuffer | Uint8Array, options: ProtectOptions): Promise<Uint8Array> {
  logger.time('ProtectPDF');
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    doc.encrypt({
      userPassword: options.userPassword,
      // Readers grant full rights to the owner password, so reusing the open password would
      // switch every restriction off for whoever can open the file: use a random one instead
      ownerPassword: options.ownerPassword || randomPassword(),
      permissions: {
        printing: options.allowPrinting ? 'highResolution' : false,
        copying: options.allowCopying,
        modifying: options.allowEditing,
        annotating: options.allowEditing,
        fillingForms: true,
        contentAccessibility: true,
        documentAssembly: options.allowEditing,
      },
    });
    const out = await doc.save({ useObjectStreams: false });
    logger.timeEnd('PdfSecurity', 'ProtectPDF');
    return out;
  } catch (err) {
    logger.error('PdfSecurity', 'Failed to protect PDF', err);
    throw err;
  }
}

export class WrongPasswordError extends Error {
  constructor() {
    super('Incorrect password');
    this.name = 'WrongPasswordError';
  }
}

/**
 * Remove the password from a PDF (requires the correct password).
 */
export async function unlockPDF(bytes: ArrayBuffer | Uint8Array, password: string): Promise<Uint8Array> {
  logger.time('UnlockPDF');
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { password, updateMetadata: false });
  } catch (err) {
    logger.warn('PdfSecurity', 'Unlock failed', err);
    throw new WrongPasswordError();
  }
  const out = await doc.save();
  logger.timeEnd('PdfSecurity', 'UnlockPDF');
  return out;
}
