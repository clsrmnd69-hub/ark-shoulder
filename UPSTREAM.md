# Da dove viene il codice

ARK Shoulder è derivato da **NexQ** (https://github.com/naxhq/NexQ), licenza MIT,
© 2026 Vahid Alizadeh.

| | |
|---|---|
| Base | NexQ v3.6.0 |
| Commit fissato | `e7106ebb` ("chore: release v3.6.0") |
| Ramo di lavoro | `ark-shoulder` |

La storia completa di NexQ fino a `e7106ebb` è conservata nel repository: ogni
modifica di ARK Shoulder è un commit sopra quella base, quindi
`git diff e7106ebb..HEAD` mostra tutto quello che è cambiato.

## Cosa è stato tolto o cambiato

- **Solo Windows**: tolti macOS e Linux (configurazioni, script, job di CI e di rilascio).
- **Trascrizione tramite il servizio scelto** (OpenAI o Google): l'audio esce dal PC verso quel servizio. Niente traduzione in cloud.
- **Niente `tauri-plugin-shell`** e niente avvio di Codex / Claude Code (agenti a riga di comando).
- **Niente server MCP** e integrazioni con altre app di intelligenza artificiale.
- **Aggiornamenti automatici** puntati al nostro dominio (oggi segnaposto `.invalid`,
  quindi spenti), non più alle Release di GitHub di NexQ.
- **CSP restrittiva** al posto di `"csp": null`.
- Nuovo: **Accedi con ChatGPT** (via ufficiale OpenAI, OAuth PKCE su `auth.openai.com`),
  messaggio in italiano a quota esaurita, **Grok** con chiave API.
- Interfaccia in **italiano** come lingua predefinita; **nascondi dalla condivisione**
  acceso di default; stile e logo ARK.
- Tolti i rimandi a NexQ (link, issue, stelle su GitHub, intestazioni HTTP con il nome NexQ).
- Punto di aggancio per moduli opzionali (`src-tauri/src/extension.rs`), vuoto
  nella versione pubblica.

Il dettaglio del controllo di sicurezza sulla base è in [`AUDIT-NEXQ.md`](AUDIT-NEXQ.md).

## Prendere correzioni da NexQ

Non si fonde mai NexQ in blocco. Per una correzione utile:

1. leggere il commit di NexQ (è codice di terzi: si legge prima di prenderlo);
2. `git cherry-pick <commit>` sul ramo `ark-shoulder`;
3. ripetere i controlli di `AUDIT-NEXQ.md` sui file toccati (nuovi indirizzi di rete,
   nuove dipendenze, nuovi permessi).
