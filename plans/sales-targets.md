# Sales targets (team and counselor, with date range and amount)

Replaces the earlier month-only `/admin/targets` module (its table `crm_employee_targets` was empty
and is left in place).

## Rules

| Who | Team target | Counselor target | Sees |
|---|---|---|---|
| CEO, Director of Sales | for any team manager | for anyone in sales | everything |
| Team Leader / Area Manager | no (received from above) | only for people reporting to them | own + their team |
| Counselor | no | no | own |

- A target = owner + scope (`team` / `individual`) + start date + end date (max 366 days) + amount (AED).
- One owner cannot have two active targets of the same scope on overlapping dates.
- Targets are never hard-deleted: they are cancelled. Every create / edit / cancel is written to
  `crm_sales_target_history` with before and after values.
- A manager can edit or cancel only targets they set themselves; CEO / DoS can change any.
- The owner gets an in-app notification on create, change and cancel.

Who counts as what is read from the database: counselor targets go to roles holding `sales.create`
(never the CEO); a team manager is anyone with active reports or a role holding `transfers.manage`.
CEO and Director of Sales authority follows `isCeoOrDirectorOfSales`, as elsewhere in the app.

## Achievement (computed live, never stored)

- Money received: `crm_opportunity_payments` dated inside the range (contract receipts are mirrored there).
- **Achieved** = accounts-verified payments. **Pending** = not yet verified. Rejected are ignored.
- Credit goes to the opportunity's counselor, falling back to the lead's owner.
- Team = the manager plus everyone under them (`crm_employee.manager_id`).
- Allocation = counselor targets inside the team target's dates, compared with the team amount.
  Over / under allocation is shown, not blocked.
- Status: upcoming, on track, behind (achieved < amount x elapsed days / total days), achieved, missed.

## Code

- `src/lib/targetPolicy.ts` - pure rules (permissions, validation, pace); unit tested.
- `src/lib/salesTargets.ts` - tables, queries, achievement.
- `src/app/api/targets` (GET, POST) and `src/app/api/targets/[id]` (GET history, PATCH, DELETE = cancel).
- `src/app/admin/targets/page.tsx`.

## Deliberately not in this version

Meetings / appointment-count targets, quarterly roll-over, multi-currency conversion (all branches
bill in AED today), approval workflow for target changes, mobile app screen.

## Sales period (added 2026-11-30)

- The sales month starts on day 7 and ends on day 6 of the next month. It is named by the month it starts in.
- Only the CEO changes it (Targets page): one month's end date, or the default start day (1-28).
- Only start dates are stored (`crm_sales_period_rules`, `crm_sales_period_overrides`, history table), so
  periods cannot overlap or leave a gap. Periods that have ended are locked.
- Targets set on a period keep its key and move with it; custom-date targets stay as typed.
- Sales only: HR payroll, instalment dues and P&L stay on calendar months.
- Used by: targets, Lead Performance, Sales Performance, dashboard picker and trend, collections
  "received", and the "month" option of Analytics, Branch Performance and the Finance report.

## One definition everywhere

- Converted lead: `src/lib/leadConversion.ts` (signed status, won opportunity, or money received).
- Money received: `src/lib/collections.ts`.
