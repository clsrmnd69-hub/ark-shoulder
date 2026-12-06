# Moduli opzionali (estensioni)

La versione pubblica di ARK Shoulder è completa da sola e **non contiene nessuna
estensione**. Il file `src-tauri/src/extension.rs` definisce solo un punto di aggancio:

- il tratto `Extension` (nome + `on_event`);
- `register()` per aggiungerne una all'avvio;
- `emit()` per consegnare eventi di testo (inizio riunione, riga di trascrizione,
  fine riunione con riassunto). **Mai audio.**

Nella versione pubblica nessuno chiama `register()`, quindi `emit()` non fa niente.

## Regole per chi scrive un'estensione

- Si compila dentro una build separata: niente caricamento di DLL o codice
  scaricato a runtime.
- Riceve solo gli eventi di testo che le vengono passati.
- Non legge l'accesso a ChatGPT né le chiavi API nel Gestione credenziali.
- Indirizzi, chiavi e configurazioni di un'estensione privata restano nel suo
  repository privato, mai in questo.

## Stato

Il punto di aggancio esiste; la consegna degli eventi dai punti della riunione
(inizio, trascrizione, fine) si collega quando servirà la prima estensione.
