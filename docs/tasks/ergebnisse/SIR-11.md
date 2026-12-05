# SIR-11: Planeten-Physik und Abbildung auf den Mix

## Umgesetzt

`web/js/planeten_logik.js` (ohne DOM, ohne Web Audio): `systemNeu`, `schritt`, `anstossen`, `zusammenstoesse`,
`mixWerte`, zusätzlich `platzieren` (Ziehen setzt die neue Kreisbahn), `ordnung` (Startbahnen), `energie`,
`position`, `planetGroesse`. Sonne im Ursprung, Bahnradius 0,06…1. `schritt` teilt intern in Teilschritte
von höchstens 0,02 s (stabil für dt bis 0,1 s, größere Werte werden auf 0,25 s begrenzt). Bahn: Kreisbahn mit
Feder und Dämpfung für den Radius, Dämpfung der Winkelgeschwindigkeit zurück zur Kreisbahn.

## Acceptance

| Punkt | Beleg |
|---|---|
| Lautstärke fällt mit dem Abstand | Test "Lautstärke fällt mit dem Abstand zur Sonne (kubisch)" |
| Pan folgt dem Winkel | Test "Pan folgt dem Winkel" (cos des Winkels) |
| Energie begrenzt nach 1000 Schritten | Test "Energie bleibt nach 1000 Schritten begrenzt" |
| Zusammenstoß erkannt und entprellt | Test "Zusammenstoß wird erkannt und entprellt" |
| Qualitätsbefehl grün | siehe PR-Text |

## Abweichungen / Risiken

Keine Abweichungen. Pan ist `cos(winkel)` (Winkel 0 = rechts). Die Entprellung läuft über die Systemzeit,
die nur `schritt` vorantreibt.
