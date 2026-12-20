# Herkunft der Testdateien (ADR 0319)

Fremde E-Rechnungen für die Tests des Lesers. Unverändert übernommen.

| Datei                                                           | Quelle                                                                                                               | Lizenz     |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------- |
| `01.01a-INVOICE_ubl.xml`, `01.01a-INVOICE_uncefact.xml`         | KoSIT, XRechnung-Testsuite `v2026-08-31` (`instances/standard/`), https://github.com/itplr-kosit/xrechnung-testsuite | Apache-2.0 |
| `01.05_minimal_test_ubl.xml`, `01.05_minimal_test_uncefact.xml` | dieselbe Testsuite (`instances/technical-cases/cius/`)                                                               | Apache-2.0 |
| `EN16931_Einfach.pdf`                                           | Mustang-Projekt (`library/src/test/resources/`), https://github.com/ZUGFeRD/mustangproject                           | Apache-2.0 |
| `ubl-creditnote.xml`                                            | Mustang-Projekt, wie oben — eine UBL-2.1-Gutschrift **ohne** EN-16931-Kennung                                        | Apache-2.0 |

Den vollständigen KoSIT-Satz prüft `e-rechnung-lesen-korpus.test.ts`, wenn `EINVOICE_KORPUS_DIR` gesetzt ist.
