import type { DemoScenario } from './types';
import { liveScenario, type DemoLine } from './liveInterview';

// The live meeting demos for Italian. The lines are written as speech recognition gives them: spoken
// Italian, lowercase, without punctuation. So a question has no question mark, and the whole line is
// what the detector lists. The answers have the form of a real one: the words to say first, then the
// key points, and no figures, authors or studies.

const MS = [134000, 142000, 151000, 158000, 167000, 175000, 184000];

/** Seven lines, the other party first: theirs are the questions. */
function lines(prefix: string, texts: string[]): DemoLine[] {
  return texts.map((text, i) => {
    const theirs = i % 2 === 0;
    return {
      id: `${prefix}${i + 1}`,
      speaker: theirs ? 'Interviewer' : 'User',
      speakerId: theirs ? 'them' : 'you',
      ms: MS[i],
      text,
      ...(theirs ? { question: text } : {}),
    };
  });
}

export const colloquioPsicologiaScenario: DemoScenario = liveScenario({
  id: 'live-colloquio-psicologia',
  name: 'Colloquio con domande di psicologia',
  description: 'Un colloquio dal vivo: ansia, motivazione e burnout, con la risposta da dire e i punti chiave',
  meetingTitle: 'Colloquio',
  otherName: 'Selezionatrice',
  segments: lines('demo-seg-it-10', [
    'bene adesso passiamo a qualcosa di più personale volevo chiederle come gestisce l\'ansia prima di una presentazione importante',
    'guardi un po\' di ansia la sento sempre mi preparo con cura e provo il discorso ad alta voce',
    'e quando un collaboratore perde la motivazione lei che cosa fa',
    'per prima cosa ci parlo a quattr\'occhi cerco di capire che cosa è cambiato per lui',
    'ha mai avuto la sensazione di essere vicino al burnout',
    'sì qualche anno fa dormivo male e non staccavo mai la testa dal lavoro poi ho imparato a darmi dei limiti',
    'senta un\'ultima cosa secondo lei come si riconosce un collega che sta andando in burnout',
  ]),
  answer: `Di solito si vede da un cambiamento: una persona prima presente e precisa diventa stanca, distaccata e più irritabile, e fa fatica anche nelle cose che le riuscivano bene.

- Stanchezza che non passa nemmeno dopo il riposo
- Distacco o cinismo verso il lavoro e i colleghi
- Resa più bassa e più errori del solito
- Il primo passo: parlarne in privato, senza giudicare`,
});

export const riunioneMotivazioneScenario: DemoScenario = liveScenario({
  id: 'live-riunione-motivazione',
  name: 'Riunione sulla motivazione del gruppo',
  description: 'Una riunione di lavoro dal vivo: stanchezza e motivazione del gruppo, con la risposta da dire e i punti chiave',
  meetingTitle: 'Riunione di gruppo',
  otherName: 'Responsabile',
  segments: lines('demo-seg-it-20', [
    'allora il gruppo mi sembra un po\' spento ultimamente tu che ne pensi',
    'sì l\'ho notato anch\'io dopo l\'ultima consegna c\'è stato un calo abbastanza netto',
    'secondo te è solo stanchezza oppure è proprio un problema di motivazione',
    'direi tutte e due le cose hanno lavorato tanto e nessuno gli ha detto bravi',
    'e come facciamo a capire chi è più in difficoltà senza metterlo in imbarazzo',
    'io farei dei colloqui a due brevi e informali senza parlare subito di risultati',
    'ok e in pratica cosa possiamo fare per ridare motivazione al gruppo',
  ]),
  answer: `Partirei da cose semplici: riconoscere il lavoro fatto, dare a ognuno un obiettivo chiaro e vicino, e lasciare più libertà su come arrivarci.

- Riconoscimento: dire con precisione che cosa è stato fatto bene
- Obiettivi chiari e raggiungibili, per sentire di nuovo che si avanza
- Più autonomia sul come, meno controllo sui dettagli
- Carichi di lavoro rivisti per chi è più stanco`,
});

export const italianDemoScenarios: DemoScenario[] = [colloquioPsicologiaScenario, riunioneMotivazioneScenario];
