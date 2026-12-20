import QRCode from 'qrcode';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { generatePublicToken } from '../utils/crypto.js';

export function ensureQrForProperty(propertyId: string) {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM qr_codes WHERE property_id = ?`).get(propertyId) as any;
  if (existing) return existing;

  const prop = db.prepare(`SELECT public_token FROM properties WHERE id = ?`).get(propertyId) as any;
  const publicToken = prop?.public_token || generatePublicToken(12);
  if (!prop?.public_token) {
    db.prepare(`UPDATE properties SET public_token = ? WHERE id = ?`).run(publicToken, propertyId);
  }

  const targetUrl = `${config.publicWebUrl}/p/${publicToken}`;
  const id = uuidv4();
  db.prepare(`
    INSERT INTO qr_codes (id, property_id, public_token, target_url)
    VALUES (?, ?, ?, ?)
  `).run(id, propertyId, publicToken, targetUrl);

  return { id, property_id: propertyId, public_token: publicToken, target_url: targetUrl, scan_count: 0 };
}

export async function generateQrPngBuffer(targetUrl: string): Promise<Buffer> {
  return QRCode.toBuffer(targetUrl, {
    type: 'png',
    width: 480,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
}

export async function generateQrSvgString(targetUrl: string): Promise<string> {
  return QRCode.toString(targetUrl, {
    type: 'svg',
    width: 480,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
}
