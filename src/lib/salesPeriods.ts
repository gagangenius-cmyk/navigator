// Storage for the sales month. Rules live in ./salesPeriodPolicy.
import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from './sequelize';
import { dubaiToday } from './dubaiDate';
import {
  DEFAULT_START_DAY, getPeriod, keyForDate, shiftKey, type PeriodConfig, type SalesPeriod,
} from './salesPeriodPolicy';

let ready: Promise<void> | null = null;
export const ensurePeriodTables = () => {
  if (!ready) {
    ready = (async () => {
      await sequelize.query(`
        CREATE TABLE IF NOT EXISTS crm_sales_period_rules (
          from_key CHAR(7) NOT NULL PRIMARY KEY,
          start_day TINYINT NOT NULL,
          set_by INT NULL,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )`);
      await sequelize.query(`
        CREATE TABLE IF NOT EXISTS crm_sales_period_overrides (
          period_key CHAR(7) NOT NULL PRIMARY KEY,
          start_date DATE NOT NULL,
          set_by INT NULL,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )`);
      await sequelize.query(`
        CREATE TABLE IF NOT EXISTS crm_sales_period_history (
          id INT AUTO_INCREMENT PRIMARY KEY,
          action VARCHAR(20) NOT NULL,
          details JSON NOT NULL,
          actor_id INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`);
      await sequelize.query(
        "INSERT IGNORE INTO crm_sales_period_rules (from_key, start_day) VALUES ('2000-01', :day)",
        { replacements: { day: DEFAULT_START_DAY } },
      );
    })().catch((error) => { ready = null; throw error; });
  }
  return ready;
};

export async function loadPeriodConfig(transaction?: Transaction): Promise<PeriodConfig> {
  await ensurePeriodTables();
  const [rules, overrides] = await Promise.all([
    sequelize.query<{ fromKey: string; startDay: number }>(
      'SELECT from_key AS fromKey, start_day AS startDay FROM crm_sales_period_rules ORDER BY from_key',
      { type: QueryTypes.SELECT, transaction },
    ),
    sequelize.query<{ periodKey: string; startDate: string }>(
      "SELECT period_key AS periodKey, DATE_FORMAT(start_date, '%Y-%m-%d') AS startDate FROM crm_sales_period_overrides",
      { type: QueryTypes.SELECT, transaction },
    ),
  ]);
  return {
    rules: rules.map((r) => ({ fromKey: r.fromKey, startDay: Number(r.startDay) })),
    overrides: Object.fromEntries(overrides.map((o) => [o.periodKey, o.startDate])),
  };
}

/** The last `count` sales periods up to and including the current one, oldest first. */
export async function recentPeriods(count: number): Promise<SalesPeriod[]> {
  const config = await loadPeriodConfig();
  const current = keyForDate(config, dubaiToday());
  return Array.from({ length: count }, (_, i) => getPeriod(config, shiftKey(current, i - count + 1)));
}
