# Replit Agent Prompt — Winco Quote Builder (Iteration)

> Paste everything below the line into the Replit Agent for the existing `winco-quote-builder` app.
> This is a change request against the current app, not a rebuild. Do not regenerate or alter the
> existing security model, admin console, database viewer, extract/load process, or audit logging.
> Apply only the changes listed, log every data change to the existing audit log, and run the
> acceptance test at the end.

---

# CHANGE REQUEST: Winco Quote Builder

You are iterating on the existing Winco Quote Builder app. Do NOT scaffold a new app and do NOT rebuild existing infrastructure (auth, roles, admin console, database viewer, database extract/load, audit logs, help guide). Make the targeted changes below, preserve all existing behavior not mentioned, and ensure every create/update/delete continues to write to the existing `audit_logs` table with previous and new values.

## Change 1 — Days Per Week field on the "2. Pricing Path" tab

Add a numeric input labeled **"Days Per Week"** on the **2. Pricing Path** tab.

- Default value: **6**.
- This field controls ONLY day-driven calculations (e.g., daily-rate jobs and any line item explicitly priced per workday).
- It must NOT change the Per Diem day count. Per Diem remains its own independent setting and continues to default to **7** days. Adding this field must not repoint, override, or recalculate Per Diem in any way.
- Persist the value on the quote record and include it in the audit log.

## Change 2 — Relabel "Crew Size" to "Total Crew Size" on the Crew tab

On the **Crew** tab, change the field label currently reading **"Crew Size"** to **"Total Crew Size"**. This sits next to a separate "Linemen Crew Size" field; the relabel disambiguates the two. Label change only. Do not change the underlying field name in the database, the value, or any calculation that references it.

## Change 3 — Customer logo upload

No change. The customer image/logo upload currently works and flows onto the quote. Do not modify or regress this feature.

## Change 4 — Remove the Email button; no in-app signing

- **Remove the "Email to Customer" button entirely** from the quote screen and any quote-action menus. Remove any associated email-send code paths and the "signatory required before emailing" validation that was tied to it.
- **Do NOT add in-app electronic signing.** Quotes are signed after download through the existing manual workflow. (Rationale: in-app signing creates a pre-signed-document risk; corporate email delivery is unreliable and gets flagged as spam.)
- **Keep the Download button.** The intended workflow is: PM downloads the quote PDF, obtains the required signature, saves it to the correct OneDrive folder, and emails the customer manually with the proper distribution list in CC.
- Leave the existing two signature blocks (PM and President) on the generated PDF intact.

## Change 5 — Deactivate the "Irby Arklahoma" rate schedule

The **Irby Arklahoma** pricing was a one-off and should no longer be selectable.

- Do NOT hard-delete the record. Set it inactive (e.g., `is_active = false`) and relabel it to **"Irby Arklahoma (One-Off – Deprecated)"**.
- Remove it from the active rate-schedule / pricing-path selection dropdowns so PMs cannot pick it on new quotes.
- Retain the record so it stays in the database viewer and audit history, and so the change is reversible.
- Existing quotes that already reference it must continue to render unchanged.

## Change 6 — Add Daily Rate pricing

Add a **Daily Rate** pricing option for small/short jobs.

- Compute the daily rate as: **Daily Rate = Weekly Rate + (Hourly Rate × 5)**, using the selected schedule's Weekly (W) and Hourly (H) aircraft rates.
- Surface it as a selectable pricing mode / line item alongside the existing weekly methodology, and have it flow onto the generated quote where a daily rate applies.
- NOTE FOR REVIEW: this formula is taken literally from the request and is being validated on a call the week of 6/29. Implement it exactly as written, but keep the calculation isolated in one clearly named function (e.g., `computeDailyRate(weekly, hourly)`) so it can be adjusted in one place after that call.

## Audit + data integrity (applies to all changes above)

- Every data mutation (new field values, the Irby Arklahoma deactivation/relabel, daily-rate config) must write to the existing `audit_logs` table with timestamp, user, table, record id, field, previous value, and new value.
- No hard deletes anywhere. Use deactivate/soft-delete patterns consistent with the existing app.

---

## ACCEPTANCE TEST — Regenerate the "Del Sol" quote

Build (or extend) an automated test that creates a quote with the inputs below and asserts the outputs match exactly. This proves the tool can reproduce the real-world Del Sol quote after these changes. The test must pass before this iteration is considered complete.

### Test inputs — Info tab

| Field | Value |
|---|---|
| Prepared For | Trevor Nolen |
| Contact Email | tnolen@irbyconstruction.com |
| Contact Phone | 601-954-5295 |
| Issued By | Trever Walker |
| Winco Contact Email | twalker@wincoservices.com |
| Winco Contact Phone | 503.678.6060 |
| Date Issued | 6/17/2026 |
| Customer Logo | Irby Construction (uploaded image) |
| Project | Del Sol |
| Date Range | 2026-06-25 to 2026-09-03 |
| Duration | 10 Weeks |
| Per Diem days | 7 |
| Per Diem rate | $284.00/day per person |

### Test inputs — line items

**Mobilization / Demobilization Requirements**
| Item | Qty / Time / Distance | Rate | Expected Total |
|---|---|---|---|
| Truck Mob/Demob | 2,000.00 miles × 2 Trucks | $5.00/mi | $20,000.00 |
| Per Diem / Lodging (mob+demob) | 4.00 days × 3 Crew | $284.00/day/ea | $3,408.00 |
| Lineman Travel Wages (mob+demob) | 32.00 hours × 3 Linemen | $172.80/hr | $16,588.80 |
| **Section subtotal** | | | **$39,996.80** |

**Customer Project Weekly Rate (Assumes 7-12s)**
| Item | Qty / Time / Distance | Rate | Expected Total |
|---|---|---|---|
| Per Diem / Lodging | 7.00 days × 3 Crew | $284.00/day/ea | $5,964.00 |
| Onsite Truck Expense | 700.00 miles × 2 Trucks | $5.00/mi | $7,000.00 |
| Trailer & Tooling | 1.00 week × 1 | $2,100.00/wk | $2,100.00 |
| **Section subtotal** | | | **$15,064.00** |

**Lineman Crew**
| Item | Qty / Time | Rate | Expected Total |
|---|---|---|---|
| Foreman x1 (Local 125 – Portland, OR) | 1.00 week × 1 | $22,118.40/wk/ea | $22,118.40 |
| Journeyman Lineman x2 (Local 125 – Portland, OR) | 1.00 week × 2 | $22,118.40/wk/ea | $44,236.80 |
| **Section subtotal** | | | **$66,355.20** |

### Test assertions

1. Each line-item total above computes exactly as shown.
2. Each of the three section subtotals equals exactly: **$39,996.80**, **$15,064.00**, **$66,355.20**.
3. The generated PDF renders all three sections, the Estimate Details boilerplate, the Terms & Conditions, and both signature blocks (PM: Ainsley Like; President: Trever Walker).
4. Per Diem in the weekly section reflects **7 days** by default.
5. The "Email to Customer" button does not appear anywhere; the Download button does.
6. "Irby Arklahoma (One-Off – Deprecated)" is not selectable in any active pricing dropdown.
7. The Crew tab field reads "Total Crew Size".

Report PASS/FAIL per assertion. Preserve the existing quote template labels exactly (including the Mob/Demob subtotal label that reads "(per week)") so the regenerated quote matches the source PDF.
