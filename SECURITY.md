# Sicurezza

ARK Shoulder tratta materiale delicato: audio e trascrizioni delle chiamate,
l'accesso a ChatGPT e le chiavi API. Le segnalazioni di problemi di sicurezza sono
benvenute e trattate con riservatezza.

## Come segnalare

**Non aprire una issue pubblica.** Usa la segnalazione privata di GitHub:
scheda **Security → Report a vulnerability** di questo repository.

Indica la versione di ARK Shoulder e di Windows, cosa succede, come riprodurlo.

## Versioni supportate

Solo l'ultima versione pubblicata.

## Cosa protegge il programma

- L'accesso a ChatGPT (OAuth PKCE su `auth.openai.com`) e le chiavi API stanno solo
  nel Gestione credenziali di Windows dell'utente; la finestra del programma non li legge.
- L'audio della riunione va al servizio scelto (OpenAI o Google) per la trascrizione; con «legge lo schermo»
  acceso, anche le immagini dello schermo vanno al servizio scelto (Claude o Gemini). L'utente decide dal menu.
- Nessuna telemetria. Gli indirizzi di rete usati sono elencati in `AUDIT-NEXQ.md`.
- Gli aggiornamenti si installano solo se firmati con la chiave del progetto.
