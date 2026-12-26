/** A restaurant's logo and cover photo. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ImageKind } from '../../shared/types.ts';
import { config } from './config.ts';
import { sha256 } from './crypto.ts';
import type { Tx } from './db.ts';
import { AppError } from './errors.ts';

/** The type comes from the bytes, never from the browser. SVG is left out because it can hold scripts. */
function typeOf(data: Buffer): string {
  if (data.subarray(0, 4).toString('hex') === '89504e47') return 'image/png';
  if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  throw new AppError(400, 'Please choose a PNG or JPEG picture.');
}

/** Settings keep a short version of each picture, so browsers fetch it again only after a change. */
export async function saveImage(tx: Tx, outletId: string, kind: ImageKind, data: Buffer | null) {
  if (data)
    await tx.query('insert into images (outlet_id, kind, type, data) values ($1, $2, $3, $4) on conflict (outlet_id, kind) do update set type = $3, data = $4', [outletId, kind, typeOf(data), data]);
  else await tx.query('delete from images where outlet_id = $1 and kind = $2', [outletId, kind]);
  await tx.query('update outlets set settings = settings || jsonb_build_object($2::text, $3::text) where id = $1', [outletId, kind, data && sha256(data.toString('base64')).slice(0, 12)]);
}

/** Pictures for a demo with a restaurant's own name, for example `data/brands/pista-house/logo.png` and `cover.jpg`. */
export async function loadBrand(tx: Tx, outletId: string, slug: string) {
  const dir = join(config.dataDir, 'brands', slug);
  if (!existsSync(dir)) return;
  for (const file of readdirSync(dir)) {
    const kind = /^(logo|cover)\.(png|jpe?g|webp)$/.exec(file)?.[1] as ImageKind | undefined;
    if (kind) await saveImage(tx, outletId, kind, readFileSync(join(dir, file)));
  }
}
