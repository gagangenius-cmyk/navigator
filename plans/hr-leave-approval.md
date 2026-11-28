# HR leave: one-step approval (2026-11-29)

## Rule (chosen by the business)
One Approve or Reject by an authorised reviewer is final.

| Reviewer | Can decide |
|---|---|
| CEO, HR / Director of Sales (`hr.update`) | anyone except themselves |
| Team Leader, Area Manager | anyone except themselves |
| Branch Manager | own branch, not themselves |

Rejection needs a reason. A decided request cannot be decided again. An employee can withdraw their own pending
request; only CEO / HR can cancel an approved one, which removes its attendance entries.

Rules live in `src/lib/leaveAccess.ts`; the API returns `can_decide` / `can_cancel` per request.

## Policy in the database
`crm_leave_type` holds each type's yearly days, pay category, notes and whether it is offered; HR / CEO edit it on
Leave Management. `crm_hr_leave_requests.leave_type` is `VARCHAR(80)` (was an ENUM). Columns are added on first use.

## Not covered
No block when a request exceeds the remaining balance; no multi-level approval; leave emails / SMS are not sent
because no provider is configured (in-app notifications only).
