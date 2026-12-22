import { shell } from 'electron';
import { existsSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { removeDownloadRequest } from './download-removal-requests';

/**
 * Mimet: a finished episode leaves the downloads list and its file goes to
 * the recycle bin, so it can still be taken back.
 */
export async function trashDownload(downloadId: number): Promise<boolean> {
    if (!Number.isSafeInteger(downloadId)) return false;
    const db = await getDatabase();
    const [row] = await db
        .select({
            filePath: schema.downloads.filePath,
            contentType: schema.downloads.contentType,
            status: schema.downloads.status,
        })
        .from(schema.downloads)
        .where(eq(schema.downloads.id, downloadId))
        .limit(1);
    if (row?.status !== 'completed' || row.contentType !== 'episode')
        return false;
    try {
        if (row.filePath && existsSync(row.filePath))
            await shell.trashItem(row.filePath);
    } catch {
        // Still open in the player, most likely: tried again later.
        return false;
    }
    return (await removeDownloadRequest(downloadId)).success;
}
