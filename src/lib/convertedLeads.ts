import { QueryTypes } from 'sequelize';
import { sequelize } from './sequelize';
import { convertedLeadSql } from './leadConversion';

/** Which of these leads are converted - for reports that work on rows already loaded. */
export async function convertedLeadIds(ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await sequelize.query<{ id: number }>(
    `SELECT l.id FROM crm_forum_leads l WHERE l.id IN (:ids) AND ${convertedLeadSql('l')}`,
    { replacements: { ids }, type: QueryTypes.SELECT },
  );
  return new Set(rows.map((r) => Number(r.id)));
}
