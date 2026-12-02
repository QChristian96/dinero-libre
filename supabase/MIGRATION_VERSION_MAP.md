# Mapa de versiones para reconstrucción local

Este mapa adapta los nombres históricos `001`–`017` al formato numérico de 14
dígitos aceptado por Supabase CLI 3.5.0. El orden lógico y el contenido SQL se
conservan. La migración `018` es una corrección incremental descubierta durante
la auditoría local de concurrencia y borrado de usuarios sintéticos.

- Las versiones de `001` a `013` son identificadores locales deterministas. No
  representan ni reparan el historial del proyecto alojado.
- Las versiones de `014` a `017` son las versiones remotas originales
  suministradas para esas migraciones.
- Este mapa no debe usarse con `migration repair`, `db push` ni `db reset
  --remote`.

| Orden | Archivo original | Archivo versionado local | Origen de versión | SHA-256 del SQL |
|---:|---|---|---|---|
| 001 | `001_initial_spaces.sql` | `20261105000101_initial_spaces.sql` | local determinista | `016B6A408E61C91C803692290323861B0F96FFF7AD95D4CD3EE1F5A6D8E2B39B` |
| 002 | `002_shared_spaces.sql` | `20261105000102_shared_spaces.sql` | local determinista | `E835DE8E834CBAA3ABE9DED3D30310658B931850D541C9A89E4E80F01BDEB023` |
| 003 | `003_transactions.sql` | `20261105000103_transactions.sql` | local determinista | `03915FD2203A4651AF05E071C3755075E75CAD0AF52CC9B72B10557240A32C11` |
| 004 | `004_monthly_budgets.sql` | `20261105000104_monthly_budgets.sql` | local determinista | `06F2DAC814D0B53466246091CDB324486F6FAEA16E886AAAC5F90340D31F72D4` |
| 005 | `005_recurring_expenses.sql` | `20261105000105_recurring_expenses.sql` | local determinista | `BFAAAA55FFB601C22F5BE32B8BE2D4B45E3ED76448874EDDCF33CE1F4D54F210` |
| 006 | `006_monthly_savings.sql` | `20261105000106_monthly_savings.sql` | local determinista | `E67B5E857AE4F1E9D732C8C60420B6C713EE131BAF61D58CF5510AD0661007D1` |
| 007 | `007_recurring_expense_payment_flow.sql` | `20261107000107_recurring_expense_payment_flow.sql` | local determinista | `44C74718E3DB404DF65456C449FF51C9BF80B20814EA3807091E2A47B3AF3EB2` |
| 008 | `008_fix_recurring_expense_payment_flow_ambiguity.sql` | `20261107000108_fix_recurring_expense_payment_flow_ambiguity.sql` | local determinista | `FD2DBA7F3DF413BE07B133A42EDDD18C745652637730B08E917156A55B329FF5` |
| 009 | `009_accumulated_balance_reconciliation.sql` | `20261128000109_accumulated_balance_reconciliation.sql` | local determinista | `590B8ADD4ABEB4049E69B669C7DD0699C7B29E09B78E9EFB678213398E82B29F` |
| 010 | `010_recurring_expense_start_month.sql` | `20261128000110_recurring_expense_start_month.sql` | local determinista | `CC11F59672104D0D4A074E27DB7A4A630780E93545F3B8B01B7A2DC0910E6244` |
| 011 | `011_recurring_expense_monthly_amounts.sql` | `20261130000111_recurring_expense_monthly_amounts.sql` | local determinista | `5EEFFE57224FBB329499DC01DBAE6F98F0B4EC5D48ED1B28237592987E6F8F18` |
| 012 | `012_credit_card_mvp.sql` | `20261130000112_credit_card_mvp.sql` | local determinista | `CAC1E3905C657BFD0500052DFE05A756483BE94B56D978D7590A9E399E24092B` |
| 013 | `013_category_budgets_and_meal_types.sql` | `20261130000113_category_budgets_and_meal_types.sql` | local determinista | `D902C6E41447F335A9EC9C960AF354311F67C90CF72FF823C65DD0E6119E4020` |
| 014 | `014_recurring_expense_end_month.sql` | `20261202060224_recurring_expense_end_month.sql` | remota original | `BFA0FEDF7875F8825ECB20B2F5B427137CA2FCF27D87FC12AD807BF96300B1A6` |
| 015 | `015_recurring_expense_configuration_versions.sql` | `20261202063923_recurring_expense_configuration_versions.sql` | remota original | `B3D8F90B38C5AEB0FA79D46F543C2F5AC6A96EACBB3FB8416789FD468FA1C32B` |
| 016 | `016_deferred_purchases.sql` | `20261202080322_deferred_purchases.sql` | remota original | `D2E8B15175F9AAB2B732C533D0C654167E85B6CC25EF6A1A2326C3F38AEFC4BE` |
| 017 | `017_deferred_purchase_corrections.sql` | `20261202083157_deferred_purchase_corrections.sql` | remota original | `59CFD38D18E6AFEE88345373BB5661F217AA86F0999454EE69CBC799B2E83616` |
| 018 | — | `20261202123454_fix_invitation_user_deletion.sql` | corrección local incremental | `1925DC5372EC48BC612B200E6088394F44D1286FE40D35441DEFE2DFCA6DD56B` |
