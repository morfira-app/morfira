# Herkunft der Testmails

Die beiden `.msg`-Dateien stammen unverändert aus dem Testordner von **msgreader**
(`@kenjiuno/msgreader`, <https://github.com/HiraokaHyperTools/msgreader>), lizenziert unter der
**Apache License 2.0** — derselben Lizenz wie Morfira Core. Umbenannt, Inhalt unverändert.

| Datei hier | Datei dort | Wozu |
|---|---|---|
| `anhang-und-eingebettet.msg` | `test/attachAndInline.msg` | Anhang plus eingebettetes Bild; HTML nur im RTF-Körper |
| `neues-outlook-nur-html.msg` | `test/newOutlook Microsoft Outlook test.msg` | neues Outlook: nur HTML, Unicode-Betreff, Message-ID |

Ausgewählt in Spike V3. Die
`.eml`-Fälle baut der Test selbst (`tests/test_notizbuch_mail.py`).
