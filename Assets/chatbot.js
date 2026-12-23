// ─── CHATBOT ───
// Widget partage sur toutes les pages du site (Assets/chatbot.css + ce fichier,
// + le fragment HTML #chatbot-btn/#chatbot-window duplique en fin de <body>).
// Les creneaux proposes viennent en direct de /.netlify/functions/get-availability
// (lecture de l'agenda Google en lecture seule) - plus de liste codee en dur.

let chatOpen = false;
let chatSel = {};
let lastAskAt = 0;
// Pile des etapes traversees, pour le bouton retour. Les sous-etapes du choix de
// creneau (periode, creneau) n'y figurent pas : elles ont leur propre retour interne.
let chatHistory = [];
let chatCurrentStep = null;
const ASK_COOLDOWN_MS = 8000;

// Langue de la page (<html lang>). Meme fichier pour le site FR et la page /en/ :
// t("texte FR", "texte EN") evite de maintenir deux copies du parcours.
const LANG = document.documentElement.lang === 'en' ? 'en' : 'fr';
const t = (fr, en) => (LANG === 'en' ? en : fr);
const FORMAT_DOMICILE = t("à domicile", "at your home or hotel");
const FORMAT_PARIS = t("au cabinet de Paris 7e (3 rue Valadon)", "at the Paris 7th clinic (3 rue Valadon)");
const BACK_LABEL = t("Retour", "Back");
const SEND_LABEL = t("Envoyer", "Send");
const WA_LABEL = t('Contacter sur WhatsApp', 'Contact on WhatsApp');
const fmtSlot = (slot) => (LANG === 'en' ? slot.replace('h', ':') : slot);

// Evenements GA4 du chatbot, pour suivre le parcours visiteur -> ouverture du
// chat -> envoi WhatsApp. N'envoie rien si le consentement cookies n'a pas
// ete donne (gtag n'existe alors pas, voir Assets/cookie-consent.js).
function trackChatEvent(name, params) {
  if (typeof gtag === 'function') gtag('event', name, params || {});
}

// Fait toujours defiler jusqu'en bas (messages + boutons), quelle que soit la fonction
// qui vient de modifier la conversation, plutot que de rappeler un scroll a la main
// dans chaque fonction d'affichage (risque d'en oublier une).
const chatBodyEl = document.getElementById('chatBody');
function scrollChatToBottom() {
  chatBodyEl.scrollTop = chatBodyEl.scrollHeight;
}
new MutationObserver(scrollChatToBottom).observe(chatBodyEl, { childList: true, subtree: true });

const WA_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>';

const flow = {
  entry: {
    msg: t("Salut champion 👋 Je suis l'assistant de Steven. Prêt à mieux récupérer ? Dis-moi ce qu'il te faut.", "Hey champ 👋 I'm Steven's assistant. Ready to recover better? Tell me what you need."),
    choices: [
      { label: t("❓ Poser une question", "❓ Ask a question"), key: null, val: null, next: "faq" },
      { label: t("📅 Réserver une séance", "📅 Book a session"), key: null, val: null, next: "start" }
    ]
  },
  faq: {
    msg: t("Dis-moi tout, je t'écoute 👇", "Tell me everything, I'm listening 👇"),
    isFreeText: true
  },
  start: {
    msg: t("Tu veux quel type de massage ?", "Which type of massage do you want?"),
    choices: [
      { label: "💪 Deep Tissue", key: "type", val: "Deep Tissue", next: "format" },
      { label: t("🏃 Massage Sportif", "🏃 Sports Massage"), key: "type", val: t("Massage Sportif", "Sports Massage"), next: "format" }
    ]
  },
  format: {
    msg: t("Parfait. Tu préfères quelle formule ?", "Great. Which option do you prefer?"),
    // Le cabinet de Paris n'est pas proposé avec l'offre découverte.
    choices: () => [
      { label: t("🏠 À domicile", "🏠 At your home or hotel"), key: "format", val: FORMAT_DOMICILE, next: "duree" },
      { label: t("🛋️ Cabinet Choisy-le-Roi", "🛋️ Choisy-le-Roi clinic"), key: "format", val: t("au cabinet de Choisy-le-Roi", "at the Choisy-le-Roi clinic"), next: "duree" },
      { label: t("🛋️ Cabinet Paris 7e", "🛋️ Paris 7th clinic"), key: "format", val: FORMAT_PARIS, next: "duree" },
      { label: t("🏋️ En salle", "🏋️ At the gym"), key: "format", val: t("en salle", "at the gym"), next: "salle" }
    ].filter(c => !(c.val === FORMAT_PARIS && chatSel.offre === 'decouverte'))
  },
  date_domicile: {
    msg: t("Quelle date tu souhaites ?", "Which date would you like?"),
    isDateInput: true
  },
  duree: {
    msg: t("Et quelle durée ?", "And how long?"),
    choices: () => {
      const nextStep = "date_domicile"; // meme parcours date -> periode -> creneau pour domicile et cabinet
      if (chatSel.format === FORMAT_PARIS) {
        return [
          { label: "1h · 100€", key: "duree", val: "1h (100€)", minutes: 60, next: nextStep },
          { label: "1h30 · 150€", key: "duree", val: "1h30 (150€)", minutes: 90, next: nextStep },
          { label: "2h · 200€", key: "duree", val: "2h (200€)", minutes: 120, next: nextStep }
        ];
      }
      const all = [
        { label: "30 min · 40€", key: "duree", val: t("30 min (40€) — cabinet uniquement", "30 min (40€), clinic only"), minutes: 30, next: nextStep },
        { label: "45 min · 60€", key: "duree", val: "45 min (60€)", minutes: 45, next: nextStep },
        { label: "1h · 80€", key: "duree", val: "1h (80€)", minutes: 60, next: nextStep },
        { label: "1h30 · 120€", key: "duree", val: "1h30 (120€)", minutes: 90, next: nextStep },
        { label: "2h · 160€", key: "duree", val: "2h (160€)", minutes: 120, next: nextStep }
      ];
      // 30 min reserve au cabinet uniquement (non rentable en deplacement, voir CONTEXT.md)
      return chatSel.format === FORMAT_DOMICILE ? all.filter(c => c.minutes !== 30) : all;
    }
  },
  salle: {
    msg: t("J'interviens dans 3 salles. Laquelle te correspond le mieux ?", "I work in 3 gyms. Which one suits you best?"),
    choices: [
      { label: "On Air Ivry-sur-Seine (94)", key: "salle", val: "On Air Ivry-sur-Seine", next: "salle_confirm" },
      { label: "On Air La Ville-du-Bois (91)", key: "salle", val: "On Air La Ville-du-Bois", next: "salle_confirm" },
      { label: "Keepcool Savigny-sur-Orge (91)", key: "salle", val: "Keepcool Savigny-sur-Orge", next: "salle_confirm" }
    ]
  },
  nom: {
    msg: t("Parfait, c'est à quel nom ?", "Great, what's your name?"),
    isTextInput: true,
    key: "nom",
    placeholder: t("Ton nom et prénom", "Your full name"),
    next: "email"
  },
  email: {
    msg: t("Ton email, pour que je t'envoie l'invitation dans ton agenda ?", "Your email, so I can send you the calendar invitation?"),
    isTextInput: true,
    key: "email",
    placeholder: t("ton@email.com", "you@email.com"),
    validate: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
    invalidMsg: t("Ça ne ressemble pas à une adresse email valide, tu peux revérifier ?", "That doesn't look like a valid email address, can you double-check?"),
    next: () => chatSel.format === FORMAT_DOMICILE ? "adresse" : "confirm"
  },
  adresse: {
    msg: t("Et ton adresse complète, pour que je sache où venir ?", "And your full address (home or hotel), so I know where to come?"),
    isTextInput: true,
    key: "adresse",
    placeholder: t("Numéro, rue, ville, code postal", "Street number, street, city, postal code"),
    next: "confirm"
  },
  // ─── Parcours carte cadeau (page carte-cadeau.html, via openGiftChat) ───
  cadeau_montant: {
    msg: t("Quel montant tu veux offrir ?", "Which amount would you like to give?"),
    choices: [
      { label: t("🎁 Découverte · 59 €", "🎁 Discovery · 59 €"), key: "montant", val: "59", next: "cadeau_pour" },
      { label: "1h · 80 €", key: "montant", val: "80", next: "cadeau_pour" },
      { label: "1h30 · 120 €", key: "montant", val: "120", next: "cadeau_pour" },
      { label: "2h · 160 €", key: "montant", val: "160", next: "cadeau_pour" },
      { label: t("✏️ Autre montant", "✏️ Other amount"), key: null, val: null, next: "cadeau_autre" }
    ]
  },
  cadeau_autre: {
    msg: t("Quel montant souhaites-tu offrir, en euros ?", "Which amount would you like to give, in euros?"),
    isTextInput: true,
    key: "montant",
    placeholder: t("Ex : 100", "E.g. 100"),
    validate: (v) => /^\s*\d{2,3}\s*(€|euros?)?\s*$/i.test(v) && parseInt(v.replace(/\D/g, ''), 10) >= 20 && parseInt(v.replace(/\D/g, ''), 10) <= 500,
    invalidMsg: t("Je n'arrive pas à enregistrer ce montant. Indique un chiffre, par exemple 100. Pour un autre montant, écris à Steven sur WhatsApp.", "I can't record that amount. Enter a number, for example 100. For a different amount, message Steven on WhatsApp."),
    next: "cadeau_pour"
  },
  cadeau_pour: {
    msg: t("C'est pour qui ? Donne-moi le prénom de la personne à qui tu l'offres.", "Who is it for? Give me the first name of the person you're giving it to."),
    isTextInput: true,
    key: "beneficiaire",
    placeholder: t("Son prénom", "Their first name"),
    next: "cadeau_nom"
  },
  cadeau_nom: {
    msg: t("Et toi, c'est quoi ton nom et prénom ?", "And you, what's your full name?"),
    isTextInput: true,
    key: "nom",
    placeholder: t("Ton nom et prénom", "Your full name"),
    next: "cadeau_email"
  },
  cadeau_email: {
    msg: t("Ton email, pour que je t'envoie la carte au format numérique ?", "Your email, so I can send you the digital gift card?"),
    isTextInput: true,
    key: "email",
    placeholder: t("ton@email.com", "you@email.com"),
    validate: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
    invalidMsg: t("Ça ne ressemble pas à une adresse email valide, tu peux revérifier ?", "That doesn't look like a valid email address, can you double-check?"),
    next: "cadeau_confirm"
  }
};

function toggleChat() {
  chatOpen = !chatOpen;
  document.getElementById('chatbot-window').classList.toggle('open', chatOpen);
  if (chatOpen) {
    document.getElementById('chatNotif').style.display = 'none';
    if (!document.getElementById('chatMessages').children.length) {
      // page carte cadeau (<body data-chat-entry="cadeau">) : la bulle arrive directement au choix du montant
      if (document.body.getAttribute('data-chat-entry') === 'cadeau') startGiftFlow(); else startChat();
    }
    trackChatEvent('chatbot_open', { entry_point: 'bubble' });
  }
}

function startChat() {
  chatSel = {};
  showStep('entry');
}

// Reinitialise et ouvre le chat : utilise par tous les raccourcis d'entree
// (boutons "rendez-vous", "offre decouverte", "poser une question"...).
function resetAndOpenChat() {
  chatOpen = true;
  document.getElementById('chatbot-window').classList.add('open');
  document.getElementById('chatNotif').style.display = 'none';
  chatSel = {};
  chatHistory = [];
  chatCurrentStep = null;
  document.getElementById('chatMessages').innerHTML = '';
  document.getElementById('chatChoices').innerHTML = '';
  trackChatEvent('chatbot_open', { entry_point: 'shortcut' });
}

// Raccourci pour tous les boutons "rendez-vous" du site (header, hero, bloc
// contact...) : ouvre le chat direct sur l'etape de reservation, sans passer
// par le choix question/reservation. offre="decouverte" tague la demande
// (bouton "Offre decouverte - 59€") pour que Steven la voie dans le recap.
function openBookingChat(offre) {
  resetAndOpenChat();
  if (offre === 'decouverte') {
    chatSel.offre = 'decouverte';
    setTimeout(() => {
      botMsg(t("Tu profites de l'offre découverte 🎁 : 1h de deep tissue ou sportif à 59€ au lieu de 80€, réservée à ta première séance.", "You're getting the discovery offer 🎁: 1h of deep tissue or sports massage for 59€ instead of 80€, reserved for your first session."));
      showStep('start');
    }, 300);
  } else if (offre === 'tarif') {
    showStep('start', t("Je te donne ton tarif en deux clics. Tu veux quel type de massage ?", "I'll give you your price in two clicks. Which type of massage do you want?"));
  } else {
    showStep('start', t("Salut champion, je vois que t'es prêt à mieux récupérer. Tu veux quel type de massage ?", "Hey champ, I see you're ready to recover better. Which type of massage do you want?"));
  }
}

// Raccourci pour les boutons "poser une question" (FAQ, articles...) : ouvre
// le chat direct sur la saisie libre de question.
function openFaqChat() {
  resetAndOpenChat();
  showStep('faq');
}

// Raccourci des boutons de la page carte cadeau : ouvre le chat sur le parcours
// carte cadeau. Sans montant, le bot demande quel montant offrir ; avec un
// montant (bouton d'une carte), il passe directement a la question suivante.
function openGiftChat(montant) {
  resetAndOpenChat();
  chatSel.cadeau = true;
  trackChatEvent('chatbot_gift_open', { montant: montant || 'a_choisir' });
  const montants = ['59', '80', '120', '160'];
  if (montant && montants.includes(String(montant))) {
    chatSel.montant = String(montant);
    chatCurrentStep = 'cadeau_montant'; // le bouton Retour ramene au choix du montant
    showStep('cadeau_pour', t("Parfait, une carte cadeau à " + montant + " € 🎁 C'est pour qui ? Donne-moi le prénom de la personne à qui tu l'offres.", "Great, a " + montant + " € gift card 🎁 Who is it for? Give me the first name of the person you're giving it to."));
  } else {
    showGiftAmountStep();
  }
}

function showGiftAmountStep() {
  showStep('cadeau_montant', t("Une carte cadeau, super idée 🎁 Quel montant tu veux offrir ?", "A gift card, great idea 🎁 Which amount would you like to give?"));
}

function startGiftFlow() {
  chatSel = { cadeau: true };
  trackChatEvent('chatbot_gift_open', { montant: 'a_choisir' });
  showGiftAmountStep();
}

function botMsg(text) {
  const el = document.createElement('div');
  el.className = 'msg-bot';
  el.textContent = text;
  document.getElementById('chatMessages').appendChild(el);
}

function userMsg(text) {
  const el = document.createElement('div');
  el.className = 'msg-user';
  el.textContent = text;
  document.getElementById('chatMessages').appendChild(el);
}

// Revient a l'etape precedente reellement traversee. La pile gere seule les
// branchements (offre decouverte qui saute la duree, domicile/cabinet/salle).
function goBack() {
  const prev = chatHistory.pop();
  if (prev) showStep(prev, undefined, true);
}

function appendBackButton(el) {
  if (!chatHistory.length) return;
  const back = document.createElement('button');
  back.className = 'chat-btn chat-back-btn';
  back.innerHTML = '<svg width="15" height="15" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M13 7H1M6 2 1 7l5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  back.title = BACK_LABEL;
  back.setAttribute('aria-label', BACK_LABEL);
  back.onclick = goBack;
  el.appendChild(back);
}

function setChoices(choices) {
  const el = document.getElementById('chatChoices');
  el.innerHTML = '';
  choices.forEach(c => {
    const btn = document.createElement('button');
    btn.className = 'chat-btn';
    btn.textContent = c.label;
    btn.onclick = () => pick(c);
    el.appendChild(btn);
  });
  appendBackButton(el);
}

function showStep(key, overrideMsg, isBack) {
  if (key === 'confirm') { showConfirm(); return; }
  if (key === 'cadeau_confirm') { showGiftConfirm(); return; }
  const step = flow[key];
  if (!step) return;
  if (!isBack && chatCurrentStep && chatCurrentStep !== key) chatHistory.push(chatCurrentStep);
  chatCurrentStep = key;
  setTimeout(() => {
    botMsg(overrideMsg || step.msg);
    if (step.isFreeText) renderFaqInputUI();
    else if (step.isTextInput) renderTextInputUI(step);
    else if (step.isDateInput) renderDateInputUI();
    else setChoices(typeof step.choices === 'function' ? step.choices() : step.choices);
  }, 300);
}

function renderFaqInputUI() {
  const el = document.getElementById('chatChoices');
  el.innerHTML = '';

  const row = document.createElement('div');
  row.className = 'chat-input-row';

  // Zone multiligne : une question tient rarement sur une ligne, et l'utilisateur
  // doit pouvoir relire ce qu'il ecrit avant d'envoyer.
  const input = document.createElement('textarea');
  input.className = 'chat-input chat-textarea';
  input.placeholder = t('Ta question...', 'Your question...');
  input.maxLength = 300;
  input.rows = 2;

  const sendBtn = document.createElement('button');
  sendBtn.className = 'chat-send-btn';
  sendBtn.textContent = SEND_LABEL;
  sendBtn.onclick = () => askFaq(input.value, sendBtn, input);

  // Entree envoie, Maj+Entree passe a la ligne : convention des messageries.
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      askFaq(input.value, sendBtn, input);
    }
  });

  // Le champ grandit avec le texte jusqu'a la limite posee en CSS.
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 96) + 'px';
  });

  row.appendChild(input);
  row.appendChild(sendBtn);
  el.appendChild(row);

  // Le prompt systeme invite le bot a renvoyer vers la reservation : le bouton
  // doit donc exister sur cet ecran, pas seulement sur l'accueil du chat.
  const reserverBtn = document.createElement('button');
  reserverBtn.className = 'chat-btn';
  reserverBtn.textContent = t('📅 Réserver une séance', '📅 Book a session');
  reserverBtn.onclick = () => { el.innerHTML = ''; showStep('start'); };
  el.appendChild(reserverBtn);

  // Pas de bouton retour ici, choix de Steven : sur l'ecran de questions la seule
  // action proposee est la reservation.

  input.focus();
}

function renderTextInputUI(step) {
  const el = document.getElementById('chatChoices');
  el.innerHTML = '';

  const row = document.createElement('div');
  row.className = 'chat-input-row';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'chat-input';
  input.placeholder = step.placeholder || '';
  input.maxLength = 200;

  const sendBtn = document.createElement('button');
  sendBtn.className = 'chat-send-btn';
  sendBtn.textContent = SEND_LABEL;
  sendBtn.onclick = () => submitTextStep(step, input.value);

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitTextStep(step, input.value);
  });

  row.appendChild(input);
  row.appendChild(sendBtn);
  el.appendChild(row);
  appendBackButton(el);
  input.focus();
}

function submitTextStep(step, rawValue) {
  const value = (rawValue || '').trim();
  if (!value) return;
  if (step.validate && !step.validate(value)) {
    botMsg(step.invalidMsg || t("Ça ne semble pas correct, tu peux réessayer ?", "That doesn't look right, can you try again?"));
    return;
  }
  userMsg(value);
  chatSel[step.key] = value;
  const nextKey = typeof step.next === 'function' ? step.next() : step.next;
  showStep(nextKey);
}

async function askFaq(rawQuestion, sendBtn, inputEl) {
  const question = (rawQuestion || '').trim();
  if (!question) return;
  if (Date.now() - lastAskAt < ASK_COOLDOWN_MS) {
    botMsg(t("Patiente quelques secondes avant une nouvelle question 🙏", "Please wait a few seconds before asking another question 🙏"));
    return;
  }
  lastAskAt = Date.now();
  userMsg(question);
  sendBtn.disabled = true;
  inputEl.disabled = true;

  try {
    const res = await fetch('/.netlify/functions/ask-faq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, lang: LANG })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.answer) {
      botMsg(data.answer);
      renderFaqInputUI();
    } else {
      botMsg(data.error || t("Je n'ai pas pu répondre. Contacte Steven directement sur WhatsApp.", "I couldn't answer. Please contact Steven directly on WhatsApp."));
      waLink(WA_LABEL, encodeURIComponent(t("Bonjour Steven, j'ai une question : ", "Hello Steven, I have a question: ") + question));
    }
  } catch (err) {
    botMsg(t("Je n'ai pas pu répondre. Contacte Steven directement sur WhatsApp.", "I couldn't answer. Please contact Steven directly on WhatsApp."));
    waLink(WA_LABEL, encodeURIComponent(t("Bonjour Steven, j'ai une question : ", "Hello Steven, I have a question: ") + question));
  }
}

// ─── Parcours domicile/cabinet : date precise choisie par le visiteur ───
const PERIODE_LABELS = LANG === 'en'
  ? { matin: '🌅 Morning', apresmidi: '☀️ Afternoon', soir: '🌙 Evening' }
  : { matin: '🌅 Le matin', apresmidi: '☀️ L\'après-midi', soir: '🌙 Le soir' };

function renderDateInputUI() {
  const el = document.getElementById('chatChoices');
  el.innerHTML = '';

  const row = document.createElement('div');
  row.className = 'chat-input-row';

  const input = document.createElement('input');
  input.type = 'date';
  input.className = 'chat-input';
  input.min = new Date().toLocaleDateString('sv-SE');
  // Bloque la saisie clavier sans passer par readonly/disabled, qui desactivent
  // aussi le picker calendrier natif dans Chrome (teste, ca cassait tout).
  input.addEventListener('keydown', (e) => e.preventDefault());
  input.addEventListener('paste', (e) => e.preventDefault());

  const sendBtn = document.createElement('button');
  sendBtn.className = 'chat-send-btn';
  sendBtn.textContent = SEND_LABEL;
  sendBtn.onclick = () => checkDateAvailability(input.value);

  row.appendChild(input);
  row.appendChild(sendBtn);
  el.appendChild(row);

  const back = document.createElement('button');
  back.className = 'chat-btn chat-back-btn';
  back.innerHTML = '<svg width="15" height="15" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M13 7H1M6 2 1 7l5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  back.title = BACK_LABEL;
  back.setAttribute('aria-label', BACK_LABEL);
  back.onclick = goBack;
  el.appendChild(back);
}

async function checkDateAvailability(dateStr) {
  if (!dateStr) return;
  const humanDate = capitalizeFirst(new Date(dateStr + 'T00:00:00').toLocaleDateString(LANG === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }));
  userMsg("📅 " + humanDate);
  document.getElementById('chatChoices').innerHTML = '';
  botMsg(t("Je vérifie mes disponibilités...", "Checking my availability..."));

  let data = null;
  try {
    const res = await fetch('/.netlify/functions/get-availability?minutes=' + (chatSel.dureeMinutes || 60) + '&date=' + dateStr + '&lang=' + LANG);
    const json = await res.json().catch(() => ({}));
    if (res.ok) data = json;
  } catch (err) {
    // repli WhatsApp gere ci-dessous
  }

  if (!data) {
    const s = chatSel;
    botMsg(t("Je n'arrive pas à vérifier mes disponibilités en direct. Contacte-moi sur WhatsApp 👇", "I can't check my availability live right now. Contact me on WhatsApp 👇"));
    waLink(WA_LABEL, encodeURIComponent(
      t("Bonjour Steven, je souhaite réserver une séance :\n", "Hello Steven, I'd like to book a session:\n") +
      t("- Type : ", "- Type: ") + s.type + "\n" +
      t("- Format : ", "- Format: ") + s.format + "\n" +
      t("- Durée : ", "- Duration: ") + s.duree
    ));
    return;
  }

  setTimeout(() => {
    if (data.disponible) {
      chatSel._creneauxParPeriode = data.creneauxParPeriode;
      chatSel._jourChoisi = data.jour;
      botMsg(t("Il y a de la dispo le " + data.jour + ". Tu préfères quel moment ?", "There's availability on " + data.jour + ". Which time of day do you prefer?"));
      renderPeriodeChoices();
    } else {
      renderDateIndisponible(data);
    }
  }, 300);
}

function renderPeriodeChoices() {
  const el = document.getElementById('chatChoices');
  el.innerHTML = '';
  const groupes = chatSel._creneauxParPeriode;
  Object.keys(PERIODE_LABELS).forEach((cle) => {
    if (groupes[cle] && groupes[cle].length) {
      const btn = document.createElement('button');
      btn.className = 'chat-btn';
      btn.textContent = PERIODE_LABELS[cle];
      btn.onclick = () => renderCreneauxPeriode(cle);
      el.appendChild(btn);
    }
  });
  const back = document.createElement('button');
  back.className = 'chat-btn chat-back-btn';
  back.innerHTML = '<svg width="15" height="15" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M13 7H1M6 2 1 7l5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  back.title = BACK_LABEL;
  back.setAttribute('aria-label', BACK_LABEL);
  back.onclick = () => renderDateInputUI();
  el.appendChild(back);
}

function renderCreneauxPeriode(cle) {
  userMsg(PERIODE_LABELS[cle]);
  document.getElementById('chatChoices').innerHTML = '';
  setTimeout(() => {
    botMsg(t("Quel créneau ?", "Which time slot?"));
    const el = document.getElementById('chatChoices');
    const jour = chatSel._jourChoisi;
    chatSel._creneauxParPeriode[cle].forEach((slot) => {
      const btn = document.createElement('button');
      btn.className = 'chat-btn';
      btn.textContent = "🕐 " + fmtSlot(slot);
      btn.onclick = () => pick({ key: "creneau", val: jour + t(" à ", " at ") + fmtSlot(slot), next: "nom", label: "🕐 " + fmtSlot(slot) });
      el.appendChild(btn);
    });
    const back = document.createElement('button');
    back.className = 'chat-btn chat-back-btn';
    back.innerHTML = '<svg width="15" height="15" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M13 7H1M6 2 1 7l5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    back.title = BACK_LABEL;
    back.setAttribute('aria-label', BACK_LABEL);
    back.onclick = () => renderPeriodeChoices();
    el.appendChild(back);
  }, 300);
}

function choisirJourAlternatif(alt) {
  chatSel._creneauxParPeriode = alt.creneauxParPeriode;
  chatSel._jourChoisi = alt.jour;
  userMsg("📅 " + alt.jour);
  document.getElementById('chatChoices').innerHTML = '';
  setTimeout(() => {
    botMsg(t("Tu préfères quel moment ?", "Which time of day do you prefer?"));
    renderPeriodeChoices();
  }, 300);
}

function renderDateIndisponible(data) {
  botMsg(t("Pas de dispo le " + data.jour + (data.alternatives.length ? ". Voici les jours juste à côté :" : ", ni les jours juste à côté."), "No availability on " + data.jour + (data.alternatives.length ? ". Here are the nearby days:" : ", nor on the days right next to it.")));
  setTimeout(() => {
    const el = document.getElementById('chatChoices');
    el.innerHTML = '';
    data.alternatives.forEach((alt) => {
      const btn = document.createElement('button');
      btn.className = 'chat-btn';
      btn.textContent = "📅 " + alt.jour;
      btn.onclick = () => choisirJourAlternatif(alt);
      el.appendChild(btn);
    });
    const autreDate = document.createElement('button');
    autreDate.className = 'chat-btn';
    autreDate.textContent = t('📆 Choisir une autre date', '📆 Pick another date');
    autreDate.onclick = () => renderDateInputUI();
    el.appendChild(autreDate);
    const back = document.createElement('button');
    back.className = 'chat-btn chat-back-btn';
    back.innerHTML = '<svg width="15" height="15" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M13 7H1M6 2 1 7l5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    back.title = BACK_LABEL;
    back.setAttribute('aria-label', BACK_LABEL);
    back.onclick = goBack;
    el.appendChild(back);
  }, 300);
}

function capitalizeFirst(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function waLink(text, msgEncoded) {
  const a = document.createElement('a');
  a.href = 'https://wa.me/33612829315?text=' + msgEncoded;
  a.target = '_blank';
  a.className = 'chat-wa-btn';
  a.innerHTML = WA_SVG + ' ' + text;
  // Evenement de conversion : clic reel sur le bouton, pas juste son affichage.
  // chatCurrentStep donne le point du parcours d'ou vient la demande (question
  // libre, reservation confirmee, evenement en salle...).
  a.addEventListener('click', () => trackChatEvent('chatbot_whatsapp_click', { step: chatCurrentStep || 'unknown' }));
  document.getElementById('chatChoices').innerHTML = '';
  document.getElementById('chatChoices').appendChild(a);
}

function pick(choice) {
  if (choice.key) chatSel[choice.key] = choice.val;
  if (choice.minutes) chatSel.dureeMinutes = choice.minutes;
  userMsg(choice.label);
  document.getElementById('chatChoices').innerHTML = '';

  if (choice.next === 'salle_confirm') {
    setTimeout(() => {
      botMsg(t("Je t'envoie ça à Steven directement 👇", "I'm sending this to Steven directly 👇"));
      const waMsg = encodeURIComponent(
        t("Bonjour Steven, je suis intéressé(e) par l'événement en salle de sport chez ", "Hello Steven, I'm interested in the gym event at ") + chatSel.salle + "."
      );
      waLink(WA_LABEL, waMsg);
    }, 300);
    return;
  }

  // L'offre decouverte est fixee a 1h a 49E : on saute l'etape duree plutot que
  // d'afficher la grille de tarifs pleins, qui contredirait le prix annonce a
  // l'ouverture du chat (49E promis, 80E affiche trois ecrans plus loin).
  if (choice.next === 'duree' && chatSel.offre === 'decouverte') {
    chatSel.duree = '1h';
    chatSel.dureeMinutes = 60;
    showStep('date_domicile', t("Ta séance découverte dure 1h. Quelle date tu souhaites ?", "Your discovery session lasts 1h. Which date would you like?"));
    return;
  }

  if (choice.next === 'duree' && chatSel.format === FORMAT_PARIS) {
    showStep('duree', t("À Paris, la durée réservée comprend ton installation et le rhabillage. Quelle durée ?", "In Paris, the booked time includes setting up and getting dressed. How long?"));
    return;
  }

  showStep(choice.next);
}

function showConfirm() {
  const s = chatSel;
  setTimeout(() => {
    botMsg(t("Voici ta demande :", "Here is your request:"));
    setTimeout(() => {
      let recap = (s.offre === 'decouverte' ? t("🎁 Offre découverte — 59€\n", "🎁 Discovery offer — 59€\n") : "") +
        s.nom + "\n" + s.email + (s.adresse ? "\n" + s.adresse : "") +
        "\n\n" + s.type + " · " + s.format + " · " + s.duree +
        t("\nCréneau : ", "\nSlot: ") + s.creneau;
      botMsg(recap);
      if (s.format === FORMAT_PARIS) {
        botMsg(t("Un acompte de 30€ te sera demandé pour confirmer la séance, remboursé si tu annules au moins 48h avant.", "A 30€ deposit will be requested to confirm the session, refunded if you cancel at least 48h ahead."));
      } else {
        botMsg(t("Un acompte de 10€ te sera demandé pour confirmer la séance, remboursé si tu annules au moins 24h avant.", "A 10€ deposit will be requested to confirm the session, refunded if you cancel at least 24h ahead."));
      }
      setTimeout(() => {
        botMsg(t("Je t'envoie ça à Steven directement 👇", "I'm sending this to Steven directly 👇"));
        const waMsg = encodeURIComponent(
          (s.offre === 'decouverte' ? t("🎁 Offre découverte (1h à 59€) :\n", "🎁 Discovery offer (1h for 59€):\n") : "") +
          t("Bonjour Steven, je souhaite réserver une séance :\n", "Hello Steven, I'd like to book a session:\n") +
          t("- Nom : ", "- Name: ") + s.nom + "\n" +
          "- Email: " + s.email + "\n" +
          t("- Type : ", "- Type: ") + s.type + "\n" +
          t("- Format : ", "- Format: ") + s.format + "\n" +
          (s.adresse ? t("- Adresse : ", "- Address: ") + s.adresse + "\n" : "") +
          t("- Durée : ", "- Duration: ") + s.duree + "\n" +
          t("- Créneau souhaité : ", "- Preferred slot: ") + s.creneau
        );
        waLink(t("Finaliser sur WhatsApp →", "Finish on WhatsApp →"), waMsg);
      }, 500);
    }, 500);
  }, 300);
}

function showGiftConfirm() {
  const s = chatSel;
  chatCurrentStep = 'cadeau_confirm';
  document.getElementById('chatChoices').innerHTML = '';
  const montant = (String(s.montant).match(/\d+/) || [''])[0];
  const intitules = {
    '59': t("Séance Découverte, 1h, première séance", "Discovery session, 1h, first session"),
    '80': t("Séance 1h", "1h session"),
    '120': t("Séance 1h30", "1h30 session"),
    '160': t("Séance 2h", "2h session")
  };
  const intitule = intitules[montant] ? ' (' + intitules[montant] + ')' : '';
  setTimeout(() => {
    botMsg(t("Voici ta demande :", "Here is your request:"));
    setTimeout(() => {
      botMsg("🎁 " + t("Carte cadeau", "Gift card") + " · " + montant + " €" + intitule +
        "\n" + t("Pour : ", "For: ") + s.beneficiaire +
        "\n" + s.nom + "\n" + s.email);
      botMsg(t("Steven te répond sur WhatsApp avec les infos pour régler par virement ou par lien de paiement, puis t'envoie la carte au format numérique dès réception.", "Steven will reply on WhatsApp with the payment details (bank transfer or payment link), then send you the digital gift card once it's paid."));
      setTimeout(() => {
        botMsg(t("Je t'envoie ça à Steven directement 👇", "I'm sending this to Steven directly 👇"));
        const waMsg = encodeURIComponent(
          t("🎁 Carte cadeau\nBonjour Steven, je souhaite offrir une carte cadeau :\n", "🎁 Gift card\nHello Steven, I'd like to give a gift card:\n") +
          t("- Montant : ", "- Amount: ") + montant + " €" + intitule + "\n" +
          t("- Pour : ", "- For: ") + s.beneficiaire + "\n" +
          t("- De la part de : ", "- From: ") + s.nom + "\n" +
          "- Email: " + s.email
        );
        waLink(t("Envoyer ma demande sur WhatsApp →", "Send my request on WhatsApp →"), waMsg);
      }, 500);
    }, 500);
  }, 300);
}

// Shake au démarrage après 5s, puis toutes les 30s si fermé
function shake() {
  if (!chatOpen) {
    const btn = document.getElementById('chatbot-btn');
    btn.classList.add('shake');
    setTimeout(() => btn.classList.remove('shake'), 700);
  }
}
setTimeout(shake, 5000);
setInterval(shake, 30000);
