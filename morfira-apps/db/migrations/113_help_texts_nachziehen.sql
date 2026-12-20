-- 113_help_texts_nachziehen.sql
-- Opposite direction to mig. 112: here it was not the UI that was outdated, but the database.
--
-- The help files under docs/help/ were edited by hand several times without the
-- parameter descriptions in `config_schema` being brought up to date — even though the generator pulls them exactly
-- from there. The docs were thus better than what the builder reads in the properties panel:
-- two capabilities were missing there entirely (result backflow of the table actions, path mode of the
-- tree), two texts carried missing umlauts from an ASCII intermediate state.
--
-- Functionally this changes nothing — they are descriptions. But a panel that conceals a capability
-- is the reason nobody uses it.

-- ── Table: the result backflow of actions (ADR 0028/0057 vicinity) was missing entirely ──────────
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Buttons je Zeile. URL/Parameter dürfen ${row.feld}-Platzhalter enthalten. Bei »Aktion ausführen« schreibt »Ergebnis → Elemente« Ergebnis-Variablen des Laufs in Seiten-Elemente zurück (abhängige Datenquellen laden neu).'::text))
 WHERE scope = 'element.table' AND field_key = 'options.rowActions';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Buttons in der Toolbar. »Auf Auswahl anwenden« verarbeitet die markierten Zeilen (Mehrfach-Auswahl nötig). »Ergebnis → Elemente« wie bei Zeilen-Aktionen.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.headerActions';

-- ── Button: where the result variable comes from and when it takes effect ───────────────────────
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Objekt Ergebnis-Variable → Element-Ref: schreibt Ergebnis-Variablen der Aktion (Step-resultKeys) nach erfolgreichem Lauf in Seiten-Elemente; abhängige Datenquellen laden neu.'::text))
 WHERE scope = 'element.button' AND field_key = 'action.resultMappings';

-- ── Tree: the path mode was not recognizable as a mode in the panel ────────────────────────────
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb('Eltern-Modus: z. B. id'::text))
 WHERE scope = 'element.tree' AND field_key = 'idField';

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Pfad-Modus (Alternative zu ID-/Eltern-Feld): Spalte mit einem Pfad wie "Projekte/2026". Die Ordner werden daraus abgeleitet, die Zeile hängt als Blatt darunter.'::text))
 WHERE scope = 'element.tree' AND field_key = 'pathField';

UPDATE app.config_schema
   SET definition = jsonb_set(
         jsonb_set(definition, '{helpText}', to_jsonb('Trennzeichen des Pfads.'::text)),
         '{defaultValue}', to_jsonb('/'::text))
 WHERE scope = 'element.tree' AND field_key = 'pathSeparator';

-- ── Record form: two texts from an ASCII intermediate state ─────────────────────────────────────
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Optional: param-Name. Alle Feldwerte gehen als ein JSON-String unter diesem param an die Submit-Action (statt jedes Feld einzeln) — für eine generische Action mit bodyJson {"$fromJson":"${params.<name>}"}. Genutzt vom wiederverwendbaren CRUD-Fragment.'::text))
 WHERE scope = 'element.record-form' AND field_key = 'submitAsBody';

UPDATE app.config_schema
   SET definition = jsonb_set(
         jsonb_set(definition, '{label}', to_jsonb('Aus Dialog-Zeile vorbefüllen (Bearbeiten)'::text)),
         '{helpText}', to_jsonb(
         'In einem dialog: befüllt die Felder aus der Zeile, die die öffnende Row-Action als Payload mitgibt — auch verschachtelte dict/list-Werte (im json-Feld), anders als Params.'::text))
 WHERE scope = 'element.record-form' AND field_key = 'prefillFromDialog';

-- ── Start workflow: that start values may carry tokens was only in the docs ─────────────────────
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Array: [{"key":"MONAT","label":"Monat","placeholder":"2026-05","defaultValue":"${page.elements.monat.value}"}]. Werte reisen als Variablen; Tokens werden beim Start aufgelöst.'::text))
 WHERE scope = 'element.workflow-trigger' AND field_key = 'payloadFields';

-- ── Title fields that resolve tokens say so too ─────────────────────────────────────────────────
-- `token` and `text` render identically in the properties panel (ConfigForm: the same case branch) —
-- the type is pure information here. Exactly that was missing: the helpTexts say “(Token erlaubt)” (token allowed), the
-- type column claimed plain text.
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{type}', to_jsonb('token'::text))
 WHERE field_key = 'title'
   AND scope IN ('element.diff', 'element.graph', 'element.property-grid', 'element.wizard')
   AND definition->>'type' = 'text';
