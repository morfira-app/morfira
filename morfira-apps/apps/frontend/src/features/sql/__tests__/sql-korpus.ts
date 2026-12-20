/**
 * The shared query corpus of the SQL draft: common queries that must survive text ↔ graphic
 * (ADR 0206) and model ↔ QBE grid (ADR 0208) losslessly. It grows with every query that
 * was represented wrongly.
 */

export const COMMON = [
  'SELECT * FROM kunden',
  'SELECT name, ort FROM kunden',
  'SELECT k.name AS kunde, k.ort FROM kunden k',
  'SELECT DISTINCT ort FROM kunden',
  'SELECT k.* FROM kunden k',
  'SELECT k.name, a.betrag FROM kunden k INNER JOIN auftraege a ON a.kunde_id = k.id',
  'SELECT k.name, a.betrag FROM kunden k JOIN auftraege a ON a.kunde_id = k.id',
  'SELECT k.name, a.betrag FROM kunden k LEFT JOIN auftraege a ON a.kunde_id = k.id',
  'SELECT k.name, a.betrag FROM kunden k LEFT OUTER JOIN auftraege a ON a.kunde_id = k.id',
  'SELECT k.name, a.betrag FROM kunden k RIGHT JOIN auftraege a ON a.kunde_id = k.id',
  'SELECT * FROM kunden k JOIN auftraege a ON a.kunde_id = k.id AND a.mandant = k.mandant',
  'SELECT * FROM a JOIN b ON b.a_id = a.id LEFT JOIN c ON c.b_id = b.id',
  'SELECT * FROM kunden CROSS JOIN monate',
  'SELECT * FROM kunden k, monate m',
  "SELECT * FROM kunden WHERE ort = 'Trier'",
  "SELECT * FROM kunden WHERE ort = 'Trier' AND umsatz > 1000",
  "SELECT * FROM kunden WHERE ort = 'Trier' OR ort = 'Köln'",
  "SELECT * FROM kunden WHERE (ort = 'Trier' OR ort = 'Köln') AND umsatz >= 10",
  "SELECT * FROM kunden WHERE ort = 'Trier' OR (umsatz > 5 AND aktiv = 1)",
  "SELECT * FROM kunden WHERE NOT (ort = 'Trier')",
  "SELECT * FROM kunden WHERE NOT ort = 'Trier'",
  "SELECT * FROM kunden WHERE ort IN ('Trier', 'Köln')",
  "SELECT * FROM kunden WHERE ort NOT IN ('Trier', 'Köln')",
  'SELECT * FROM kunden WHERE id IN (1, 2, 3)',
  'SELECT * FROM auftraege WHERE betrag BETWEEN 100 AND 500',
  "SELECT * FROM kunden WHERE name LIKE 'M%'",
  "SELECT * FROM kunden WHERE name NOT LIKE 'M%'",
  'SELECT * FROM kunden WHERE email IS NULL',
  'SELECT * FROM kunden WHERE email IS NOT NULL',
  'SELECT * FROM kunden WHERE umsatz <> 0',
  'SELECT * FROM kunden WHERE umsatz < 10 AND umsatz <= 20',
  "SELECT * FROM kunden WHERE plz = '54290'",
  'SELECT * FROM a JOIN b ON b.a_id = a.id WHERE a.x = b.y',
  'SELECT ort, COUNT(*) AS anzahl FROM kunden GROUP BY ort',
  'SELECT ort, SUM(umsatz) FROM kunden GROUP BY ort HAVING SUM(umsatz) > 1000',
  'SELECT ort, AVG(umsatz), MIN(umsatz), MAX(umsatz) FROM kunden GROUP BY ort',
  'SELECT ort, name, COUNT(*) FROM kunden GROUP BY ort, name',
  'SELECT * FROM kunden ORDER BY name',
  'SELECT * FROM kunden ORDER BY ort ASC, name DESC',
  'SELECT preis * menge AS netto FROM positionen',
  "SELECT CASE WHEN betrag > 100 THEN 'gross' ELSE 'klein' END AS klasse FROM auftraege",
  'SELECT UPPER(name) FROM kunden',
  'SELECT * FROM kunden WHERE id IN (SELECT kunde_id FROM auftraege WHERE betrag > 100)',
  'SELECT * FROM kunden WHERE UPPER(name) = UPPER(ort)',
  "SELECT * FROM kunden WHERE aktiv = 1 AND (ort = 'A' OR ort = 'B' OR ort = 'C')",
  'SELECT COUNT(*) FROM kunden',
  'SELECT ort AS stadt, COUNT(*) AS n FROM kunden GROUP BY ort ORDER BY n DESC',
  'SELECT * FROM kunden k LEFT JOIN auftraege a ON a.kunde_id = k.id WHERE a.id IS NULL',
  'SELECT DISTINCT k.ort FROM kunden k JOIN auftraege a ON a.kunde_id = k.id',
  "SELECT * FROM kunden WHERE NOT (ort = 'A' OR ort = 'B')",
  "SELECT * FROM kunden WHERE umsatz > 0 AND umsatz < 100 AND ort <> 'X'",
  "SELECT name FROM kunden WHERE ort LIKE '%a%' ORDER BY name",
  'SELECT * FROM a JOIN b ON b.a_id = a.id JOIN c ON c.b_id = b.id JOIN d ON d.c_id = c.id',
  'SELECT ort, MAX(umsatz) AS spitze FROM kunden WHERE aktiv = 1 GROUP BY ort HAVING MAX(umsatz) > 10 ORDER BY spitze DESC',
  "SELECT * FROM kunden WHERE ort IS NULL OR ort = 'x'",
  'SELECT k.name FROM kunden AS k',
];
export const TOKENS = [
  "SELECT * FROM kunden WHERE ort = '${page.elements.ort.value}'",
  'SELECT * FROM kunden WHERE id = ${params.id}',
  "SELECT * FROM kunden WHERE name LIKE '%${page.elements.suche.value}%'",
  "SELECT * FROM auftraege WHERE datum BETWEEN '${page.elements.von.value}' AND '${page.elements.bis.value}'",
  'SELECT * FROM kunden WHERE ort IN (${page.elements.orte.value})',
];
export const PG_ONLY = [
  'SELECT * FROM kunden LIMIT 10',
  'SELECT * FROM kunden LIMIT 10 OFFSET 20',
  'SELECT * FROM kunden OFFSET 5',
  "SELECT * FROM kunden WHERE name ILIKE 'm%'",
  'SELECT "Kunden Name" FROM "Kunden"',
  'SELECT * FROM app.kunden',
  'SELECT k.name, a.betrag FROM kunden k FULL OUTER JOIN auftraege a ON a.kunde_id = k.id',
  'SELECT k."Ort" AS "Wohnort" FROM kunden k',
];
export const MYSQL_ONLY = [
  'SELECT * FROM kunden LIMIT 10',
  'SELECT * FROM kunden LIMIT 20, 10',
  'SELECT `Kunden Name` FROM `Kunden`',
];
export const TSQL_ONLY = [
  'SELECT TOP 10 * FROM kunden',
  'SELECT DISTINCT TOP 5 ort FROM kunden',
  'SELECT [Kunden Name] FROM [dbo].[Kunden]',
  'SELECT * FROM kunden ORDER BY name OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY',
  'SELECT k.name, a.betrag FROM kunden k FULL OUTER JOIN auftraege a ON a.kunde_id = k.id',
];

/**
 * Action queries (ADR 0220) — readable only in the `write` step (`sqlToModel(…, { actions: true })`).
 * The same invariant as for the selection: `parse(build(parse(sql)))` ≡ `parse(sql)`.
 */
export const ACTIONS = [
  "UPDATE filme SET titel = 'Neu' WHERE nr = 5",
  'UPDATE filme SET preis = preis * 1.1, menge = 0',
  "UPDATE filme SET kategorie = 'Kinder' WHERE kategorie = 'Familie' OR kategorie = 'Jugend'",
  "UPDATE filme SET disk = NULL WHERE disk IN ('VHS', 'LD')",
  "UPDATE filme SET titel = UPPER(titel) WHERE titel LIKE 'a%'",
  "UPDATE filme SET titel = '${page.elements.titel.value}' WHERE nr = ${params.nr}",
  'UPDATE filme SET bestand = bestand - 1 WHERE nr = 7 AND bestand > 0',
  'DELETE FROM filme WHERE nr = 5',
  'DELETE FROM filme',
  'DELETE FROM filme WHERE gekauft IS NULL AND (disk = 1 OR disk = 2)',
  'DELETE FROM filme WHERE nr IN (SELECT nr FROM archiv)',
  'DELETE FROM filme WHERE nr = ${vars.nr}',
  'INSERT INTO archiv (nr, titel) SELECT nr, titel FROM filme',
  "INSERT INTO archiv (nr, titel) SELECT f.nr, f.titel FROM filme f WHERE f.disk = 'DVD'",
  'INSERT INTO archiv (nr, titel) SELECT f.nr, f.titel FROM filme f JOIN kauf k ON k.nr = f.nr',
  'INSERT INTO statistik (ort, n) SELECT ort, COUNT(*) FROM kunden GROUP BY ort',
  "INSERT INTO archiv (nr, titel) VALUES (1, 'Metropolis')",
  'INSERT INTO archiv (nr, titel) VALUES (${params.nr}, UPPER(${params.titel}))',
];
export const PG_ACTIONS = [
  "UPDATE app.filme SET titel = 'x' WHERE nr = 1",
  'DELETE FROM app.filme WHERE nr = 1',
  'INSERT INTO app.archiv (nr) SELECT nr FROM app.filme',
  'UPDATE "Filme" SET "Titel" = \'x\'',
];
