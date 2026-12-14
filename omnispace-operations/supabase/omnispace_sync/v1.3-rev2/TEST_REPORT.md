# ProGear v1.3-rev2: test report

**Result: 140 of 140 checks pass, and all 21 deliberately broken copies of 020 are caught.** Full output:
`tests/TEST_OUTPUT_rev2.txt`.

## What was tested

- **Schema:** ProGear's own export of 14 Dec 2026 (`schema_export_20261214_updated.sql`, SHA-256 `c2450ef0...2b90`),
  with only the lines plain PostgreSQL 16 cannot run removed (byte-order mark, vault, pg_stat and publication lines).
  It includes ProGear's `omnispace_set_updated_at()` function, its 24 triggers, the discount-allocation trigger,
  the loyalty trigger, the return-reason copy and approved-at triggers.
- **Data:** fictional sales, lines, returns, cost layers, stock and discount codes written by the test suite.
  ProGear's own discount trigger stores the line discounts, as at the real checkout.
- **Where:** a disposable local PostgreSQL 16 server. No real database, Supabase project or repository was read
  from or written to by the tests.

## What the checks cover

- Pre-flight 2.1 to 2.5 from the shipped file (2.5 lists only the one order whose line discounts don't add up).
- 010 installs over existing data; fills `updated_at` from existing dates; adds the 6 triggers and 2 indexes;
  a second run stops cleanly and changes nothing.
- 020 installs, runs twice safely, and passes every contract check for order lines, returns, products, inventory
  snapshots and control totals, including paging, the Manila day boundary, tax and shipping splits, discounted
  refund splits, FIFO cost, change detection after edits, cancels, cost layers added later and the midnight
  stock rollover.
- 030 installs twice; acceptance 4.1 to 4.5 from the shipped file and the onboarding doc.
- Rollback: each rollback refuses in the wrong order and changes nothing; in the right order the schema returns
  exactly to its pre-010 state, nothing of OmniSpace is left, and no ProGear data changes. The onboarding doc's
  manual removal commands were tested too.

## Correction to the earlier psg-v13 test

The psg-v13 output labelled "test_output_schema_20261214" was run on a copy made on 13 Dec that did not yet have
`returns.return_reason` or `trg_omnispace_set_updated_at`. This rev2 run uses ProGear's real 14 Dec export.
