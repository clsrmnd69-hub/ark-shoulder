<p align="center">
  <img src="public/ark-shoulder-logo.png" alt="ARK Shoulder" width="96">
</p>

<h1 align="center">ARK Shoulder</h1>

<p align="center">L'assistente che ti sta accanto durante le videochiamate su Windows.</p>

---

ARK Shoulder ascolta la chiamata dal tuo PC (il tuo microfono e l'audio degli altri),
scrive quello che viene detto e, quando serve, ti suggerisce cosa rispondere in un
piccolo pannello che **gli altri non vedono** anche se condividi lo schermo.
Nella chiamata non entra nessun "bot": tutto succede sul tuo computer.

La guida completa, passo per passo, è in [docs/GUIDA.md](docs/GUIDA.md). Dentro il programma la trovi premendo **Aiuto**.

## Come si installa

1. Scarica il file **`ARK Shoulder_…_x64-setup.exe`** che ti abbiamo mandato.
2. Fai doppio clic sul file.
3. **Se Windows mostra la schermata blu «Windows ha protetto il PC»:**
   clicca su **Ulteriori informazioni**, poi sul pulsante **Esegui comunque**.
   Succede perché il programma è nuovo e non ha ancora la firma digitale: è normale.
4. L'installazione finisce da sola. ARK Shoulder si apre e trovi l'icona nel menu Start.

Non servono permessi da amministratore.

## Il primo avvio

Al primo avvio ARK Shoulder ti guida in pochi passi.

**Collega l'intelligenza artificiale.** Hai due strade:

- **Accedi con ChatGPT** (consigliato se hai già un abbonamento ChatGPT).
  Clicca il pulsante: si apre la pagina ufficiale di OpenAI nel browser, entri con il
  tuo account come fai di solito e torni al programma. Fatto.
  ARK Shoulder usa il **tuo** abbonamento: non paghi niente in più.
- **Chiave API** (se non hai l'abbonamento, o per usare Claude, Gemini o Grok).
  Incolla la chiave che ti dà il fornitore. Si paga a consumo, direttamente al fornitore.

**Scegli microfono e audio del PC.** Di solito vanno bene quelli proposti.
Se Windows chiede il permesso di usare il microfono, rispondi **Sì**.

## Come si usa

- Quando parte una chiamata su Zoom, Teams, Google Meet o WhatsApp, ARK Shoulder ti
  chiede se vuoi che ascolti.
- Il pannello mostra quello che viene detto. Quando l'altro ti fa una domanda, compare
  un suggerimento di risposta.
- **Ctrl + Maiusc + Spazio**: chiedi subito un suggerimento, da qualsiasi programma.
- **Ctrl + Maiusc + H**: nascondi o rimostra il pannello alla condivisione schermo.
- A fine chiamata trovi il riassunto con le cose da fare.

Le scorciatoie si cambiano nelle Impostazioni.

**Il pannello è nascosto dalla condivisione schermo** fin dal primo avvio: se condividi
lo schermo, gli altri non lo vedono.

## Se finisce la quota di ChatGPT

L'abbonamento ChatGPT ha un limite di utilizzo. Se lo raggiungi, ARK Shoulder te lo dice
chiaramente e ti propone di aggiungere una chiave API per continuare. Altrimenti basta
aspettare che la quota si rinnovi.

## La tua privacy

- L'audio della chiamata viene trascritto **sul tuo PC** e non viene inviato a nessuno.
  Non viene salvato sul disco, a meno che tu non attivi la registrazione nelle Impostazioni.
- Al fornitore di intelligenza artificiale che hai scelto (ChatGPT, Claude, Gemini o Grok)
  parte solo il **testo** necessario per il suggerimento.
- L'accesso a ChatGPT e le chiavi API restano **solo sul tuo PC**, custoditi nel
  Gestione credenziali di Windows. Non passano da nessun nostro server.
- Il programma non raccoglie statistiche d'uso.
- È corretto avvisare gli altri partecipanti che stai trascrivendo la chiamata.

## Disinstallare

Impostazioni di Windows → App → App installate → ARK Shoulder → Disinstalla.

---

## Per chi sviluppa

ARK Shoulder è una versione derivata di [NexQ](https://github.com/naxhq/NexQ)
(licenza MIT, © Vahid Alizadeh), fissata al commit `e7106ebb` (v3.6.0) e ridotta a Windows.
Cosa è stato tolto, cambiato e controllato è descritto in:

- [`UPSTREAM.md`](UPSTREAM.md): da dove viene il codice e come si confronta con la base.
- [`AUDIT-NEXQ.md`](AUDIT-NEXQ.md): controllo di telemetria e collegamenti verso l'esterno.
- [`docs/PUBBLICARE.md`](docs/PUBBLICARE.md): come si costruisce e si pubblica l'installer.

Compilazione (su Windows, con Node 24, Rust 1.100 e Visual Studio Build Tools):

```powershell
npm ci
npx tauri build
```

L'installer viene costruito da GitHub Actions (`.github/workflows/release.yml`,
runner `windows-latest`).

Licenza: MIT, vedi [`LICENSE`](LICENSE) e [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
