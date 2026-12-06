# Costruire e pubblicare l'installer

L'installer di ARK Shoulder si costruisce su **GitHub Actions**, su un computer
Windows messo a disposizione da GitHub (`windows-latest`). Dal server Linux non si
compila: lì si scrive e si controlla il codice.

## 1. Primo giro (una volta sola)

1. **Creare il repository pubblico** su GitHub, vuoto (senza README né licenza),
   per esempio `ark-shoulder`. Pubblico perché l'accesso self-service di OpenAI per
   "Accedi con ChatGPT" e la firma gratuita di SignPath valgono per progetti open source.
2. **Caricare il codice** dal ramo `ark-shoulder`, come ramo `main`:
   ```bash
   git remote add origin git@github.com:<account>/ark-shoulder.git
   git push -u origin ark-shoulder:main
   git push origin --tags
   ```
3. In **Settings → Actions → General** lasciare abilitate le Actions.

## 2. Costruire un installer di prova

1. Su GitHub: **Actions → "Rilascio (installer Windows)" → Run workflow**.
2. Alla fine (20-40 minuti la prima volta), nella pagina del giro, sezione
   **Artifacts**, scaricare `windows-installer`: dentro c'è
   `ARK Shoulder_0.1.0_x64-setup.exe`.

Il giro a mano non pubblica niente: serve per provare.

## 3. Pubblicare una versione

1. Aggiornare la versione (`package.json`, `src-tauri/tauri.conf.json`,
   `src-tauri/Cargo.toml`) e `CHANGELOG.md`.
2. Creare il tag e caricarlo: `git tag v0.1.0 && git push origin v0.1.0`.
3. Il workflow costruisce l'installer e crea la Release di GitHub con il file da scaricare.

## 4. Firma del codice (oggi SPENTA)

Senza firma Windows mostra "PC protetto da Windows" (si supera con
*Ulteriori informazioni → Esegui comunque*, spiegato nel README).

Il passo di firma è già nel workflow e si accende così, quando si sceglie:

- **SignPath Foundation** (gratuito per open source, richiede domanda e approvazione):
  - variabili del repository: `CODE_SIGNING = signpath`, `SIGNPATH_ORGANIZATION_ID`,
    `SIGNPATH_PROJECT_SLUG` (default `ark-shoulder`);
  - segreto: `SIGNPATH_API_TOKEN`.
- Un certificato a pagamento (per esempio Azure Trusted Signing) richiede di
  sostituire il passo SignPath: si decide prima di spendere.

Finché `CODE_SIGNING` non vale `signpath`, il workflow salta la firma.

## 5. Aggiornamenti automatici (oggi SPENTI)

Il programma controlla gli aggiornamenti su un indirizzo nostro, non su GitHub.
Oggi l'indirizzo è un segnaposto (`aggiornamenti.example.invalid`), quindi non
controlla niente. Per accenderli:

1. Generare la coppia di chiavi dell'aggiornamento **sul proprio PC**:
   `npx tauri signer generate -w ark-shoulder-updater.key`
   (la chiave privata non va mai nel repository).
2. Mettere la chiave **pubblica** in `src-tauri/tauri.conf.json` →
   `plugins.updater.pubkey`, e l'indirizzo vero in `plugins.updater.endpoints`
   (es. `https://aggiornamenti.<dominio>/ark-shoulder/latest.json`).
3. Segreti del repository: `TAURI_SIGNING_PRIVATE_KEY`,
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Variabile: `UPDATE_BASE_URL`
   (es. `https://aggiornamenti.<dominio>/ark-shoulder`).
4. A ogni tag il workflow produce l'artifact `update-manifest` con `latest.json`:
   caricare sul server `latest.json`, l'installer e il suo `.sig`.

Una copia installata accetta solo aggiornamenti firmati con quella chiave.
