# Gattolandia V4 · checkpoint rifiniture finali

Branch feat/redesign-v3, base e HEAD 57a71783110708be9ccfa83d1bebccb3e0419498. Modifiche locali non committate; nessun push, deploy o contatto esterno.

## Completato
- Atmosfera globale limitata alla Home; Nilo reversibile e preferenza manuale gatto-motion persistente. Schede con reveal progressivo e hover/focus discreti.
- Copertine per fase Roadmap in Studio: libreria autorizzata, upload con pipeline esistente, crop/alt, bozza/preview/pubblicazione, asset solo se referenziati e protezione dai delete.
- Impostazioni Candidature owner-only persistenti (schema 8), default chiuso e messaggio del 7 gennaio 2027; chiusura blocca challenge e invio lato server. Rollback documentato.

## Verifiche finali
- Node integrazione: 44/44 PASS; snapshot Python: 7/7 PASS.
- Playwright UI: PASS su pagine, Studio e flussi simulati; camera: PASS con GPU off, reduce emulato e no-preference, desktop/mobile, avanti/indietro e fallback.
- Export locale: 25.057.757 byte ZIP, 25.283.615 byte (24,11 MiB) non compressi, limite 80 MiB; 28 frame Nilo desktop + 28 mobile.
- Git diff check PASS. Riferimenti, screenshot e dettagli sono in C:\Users\proprietario\Downloads\Gattolandia-Review-V4-Finale\report.md.

## Preview e prossima azione
- Preview isolata: http://127.0.0.1:29785/local/site/; Studio: http://127.0.0.1:29785/admin/ (accesso owner simulato disponibile dalla schermata di login). Il profilo usa dati locali in %TEMP%\gatto-review-v4-finale-preview, non il DB live.
- Sito e Studio sono pronti per l’ultima revisione visiva owner. Non pubblicare né integrare finché l’owner non approva.
- Prova Windows: Chrome con --disable-gpu; SPI_GETCLIENTAREAANIMATION=0, ma prefers-reduced-motion restituito dal browser è false. La modalità reduce è stata quindi verificata nella matrice Playwright emulata.
