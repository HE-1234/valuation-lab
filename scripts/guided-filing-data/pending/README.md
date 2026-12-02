# Pending-company research through December 1, 2026

The [manifest](manifest.json) records the latest fiscal year and trailing twelve months gathered for each directory company, with original filing links and open inputs. A schema check confirms the structure, dates and reconciliation rules. The company still needs a reviewed Studio case before it appears as ready to value.

- Each ticker file follows the [Guided filing schema](../SCHEMA.md). Missing facts use `null` when no comparable reported quantity is available. Amounts are in reporting-currency millions and share counts are in millions, unless the evidence specifies otherwise.
- [Annual history](annual-history.json) preserves fiscal-year comparisons and evidence. Read any comparability notes before using growth and capital ratios across business combinations, accounting changes or an IPO.
- [U.S. quotes](quotes.json) record dated issuer closes or Nasdaq regular-session last sales as identified in each record. [Reporting-currency quotes](reporting-quotes.json) cover the TWSE, HKEX and Xetra share classes for ASE, Alibaba and SAP. Check the security, currency and ADS ratio before using either quote basis.
- The `research` folder contains source reconciliations for financing, employee awards and geography. Its model input review records put estimates under `estimated` with a method and source. Use the period-matched filing record to review the input before activating a case.

Visa is available in the local Studio with its [filing record](../V.json).
