import { and, eq, sql, type SQLWrapper } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { applyExplicitCategoryVisibility } from './category-visibility';
import { toXtreamContentValue } from './content.operations';
import { chunkValues } from './operation-control';
import { getAppState } from './playlist.operations';
import { normalizeXtreamContentValues } from './xtream-content-operation-steps';

const ROWS_PER_STATEMENT = 100;
const STATEMENTS_PER_TRANSACTION = 20;

export interface XtreamCatalogMergeResult {
    success: boolean;
    /** The catalog was never fully imported; the import owns it. */
    skipped?: true;
    added: number;
}

/**
 * Mimet: adds the provider's new films or series to a saved catalog and
 * updates changed ones in place. Nothing is deleted and row ids stay, so
 * favorites, history, hidden categories and open pages are untouched, and a
 * merge cut short leaves a usable catalog.
 */
export async function mergeXtreamCatalog(
    db: AppDatabase,
    playlistId: string,
    type: 'movie' | 'series',
    categories: Array<{
        category_name: string;
        category_id: string | number;
    }>,
    streams: Array<Record<string, unknown>>,
    lockedCategoryXtreamIds: number[] = []
): Promise<XtreamCatalogMergeResult> {
    const status = await getAppState(
        db,
        `xtream-import-status:${playlistId}:${type}`
    );
    if (status !== 'completed')
        return { success: true, skipped: true, added: 0 };

    const dbType = type === 'movie' ? 'movies' : 'series';
    const scope = and(
        eq(schema.categories.playlistId, playlistId),
        eq(schema.categories.type, dbType)
    );
    const countRows = () =>
        db
            .select({ count: sql<number>`count(*)` })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(and(scope, eq(schema.content.type, type)))
            .get()?.count ?? 0;
    const before = countRows();

    const locked = new Set(lockedCategoryXtreamIds);
    const categoryValues = categories.flatMap((category) => {
        const xtreamId = Number.parseInt(String(category.category_id), 10);
        return Number.isNaN(xtreamId) || !category.category_name
            ? []
            : [
                  {
                      playlistId,
                      name: category.category_name,
                      type: dbType as 'movies' | 'series',
                      xtreamId,
                      hidden: false,
                      locked: locked.has(xtreamId),
                  },
              ];
    });
    db.transaction((tx) => {
        const values = applyExplicitCategoryVisibility(
            tx,
            playlistId,
            categoryValues
        );
        for (const chunk of chunkValues(values, 1000)) {
            tx.insert(schema.categories)
                .values(chunk)
                .onConflictDoUpdate({
                    target: [
                        schema.categories.playlistId,
                        schema.categories.type,
                        schema.categories.xtreamId,
                    ],
                    // Visibility and locks of a known category stay as they are.
                    set: { name: sql`excluded.name` },
                    setWhere: sql`${schema.categories.name} <> excluded.name`,
                })
                .run();
        }
    });

    const rows = db
        .select({
            id: schema.categories.id,
            xtreamId: schema.categories.xtreamId,
        })
        .from(schema.categories)
        .where(scope)
        .all();
    const values = normalizeXtreamContentValues(
        streams,
        type,
        rows,
        toXtreamContentValue
    ).filter((value) => value.xtreamId > 0);

    // A field the provider left empty keeps what is saved.
    const { title, added, rating, posterUrl } = schema.content;
    const kept = (name: string, column: SQLWrapper) =>
        sql`coalesce(nullif(${sql.raw(`excluded.${name}`)}, ''), ${column})`;
    const next = {
        title: kept('title', title),
        added: kept('added', added),
        rating: kept('rating', rating),
        posterUrl: kept('poster_url', posterUrl),
    };
    for (const statements of chunkValues(
        chunkValues(values, ROWS_PER_STATEMENT),
        STATEMENTS_PER_TRANSACTION
    )) {
        db.transaction((tx) => {
            for (const chunk of statements) {
                tx.insert(schema.content)
                    .values(chunk)
                    .onConflictDoUpdate({
                        target: [
                            schema.content.categoryId,
                            schema.content.type,
                            schema.content.xtreamId,
                        ],
                        set: next,
                        setWhere: sql`${title} IS NOT ${next.title}
                            OR ${added} IS NOT ${next.added}
                            OR ${rating} IS NOT ${next.rating}
                            OR ${posterUrl} IS NOT ${next.posterUrl}`,
                    })
                    .run();
            }
        });
        // The person is using the app meanwhile: let their reads go first.
        await new Promise<void>((resolve) => setImmediate(resolve));
    }

    return { success: true, added: countRows() - before };
}
