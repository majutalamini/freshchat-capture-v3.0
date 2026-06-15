const STORAGE_KEY = 'freshchatCaptureData';
const API_KEY_STORAGE = 'geminiApiKey';

// ── UI helpers ────────────────────────────────────────────────────────────────
function showStatus(message, type = 'success') {
  const bar = document.getElementById('statusBar');
  bar.textContent = message;
  bar.className = `status-bar ${type}`;
}
function hideStatus() {
  document.getElementById('statusBar').className = 'status-bar hidden';
}
function setRawOutput(text) { document.getElementById('output').value = text; }
function setSummary(text)   { document.getElementById('summary').value = text; }

// ── API Key ───────────────────────────────────────────────────────────────────
async function loadApiKey() {
  const { [API_KEY_STORAGE]: key = '' } = await chrome.storage.local.get(API_KEY_STORAGE);
  if (key) document.getElementById('apiKeyInput').value = key;
}
async function saveApiKey() {
  const key = document.getElementById('apiKeyInput').value.trim();
  if (!key) { showStatus('Insira uma chave válida antes de salvar.', 'error'); return; }
  await chrome.storage.local.set({ [API_KEY_STORAGE]: key });
  showStatus('✅ Chave salva com sucesso!', 'success');
  setTimeout(hideStatus, 2000);
}
function getApiKey() { return document.getElementById('apiKeyInput').value.trim(); }

// ── Monta texto limpo da conversa ─────────────────────────────────────────────
function buildConversationText(messages) {
  // Padrões que indicam LIXO — interface, sistema, outras conversas
  const NOISE = [
    /^\d{1,2}:\d{2}(\s?(AM|PM))?$/i,           // horários isolados
    /\d{1,2}:\d{2}\s?(AM|PM),\s+\d+ /i,       // "1:48 PM, 8 Jun 2026"
    /registro de previsibilidade/i,
    /sla policy/i,
    /resolved by|luciano linemburg resolved/i,
    /marked as helpful/i,
    /select message template|please select the proactive/i,
    /send dm|send template|reply to customer/i,
    /resolved in n1|ticket resolution job/i,
    /load more|load more conversations/i,
    /\bfn canc\b/i,
    /reply private note/i,
    /^https?:\/\//i,
    /avalie.*atendimento|sua opinião é muito importante/i,
    /peço que não esqueça de avaliar/i,
    /espero que tenha atendido/i,
    /solicito que.*avalie/i,
    /isso me ajuda muito/i,
    /seu atendimento foi encerrado|atendimento foi encerrado automaticamente/i,
    /fique à vontade para nos chamar/i,
    /agradecemos a você pelo contato/i,
    /roteador.*resolução|resolução enviada para fila/i,
    /ativação e - csm/i,
    /whatsapp_\+/i,
    /\*registro de previsibilidade concluído\*/i,
    /^#roteador#/i,
    /keyboard shortcuts|ctrl shift|alt shift|ctrl alt/i,  // atalhos de teclado
    /intelliassign|freddy|send pre-created/i,              // UI do freshdesk
    /phone number \+|show more conversation properties/i, // painel lateral
    /conversation was assigned/i,                           // logs do sistema
    /search request onboarding|team inbox|all resolved/i,  // navegação
    /any topic any status/i,
    /not available conversations history/i,
    /know your customer|contact info/i,
    /view all customer conversations/i,
    /rated \d+ out of \d+/i,                             // avaliação
    /- next fit$/i,                                         // títulos de menu
    /\d+ (minutes?|hours?) ago$/i,                        // lista de conversas
    /resolved whatsapp$/i,
    /^, .+ resolved/i,
    /nextzinho - whatsapp/i,
    /bem-vindo a central de atendimento/i,
    /seu atendimento está sendo atribuído/i,
    /após o envio.*dia útil/i,
    /sem o preenchimento.*processo/i,
    /para seguir com a formalização/i,
    /conforme previsto em contrato/i,
    /tenha um excelente dia/i,
    /qualquer dúvida conte com o nosso time/i,
    /^(sim|não|ok|exato|combinado|claro|leandro|luana)$/i,
    /emailunidade|e_mail|multiunidade/i,
  ];

  const isNoise = (t) => {
    if (!t || t.length < 8) return true;
    return NOISE.some(r => r.test(t.trim()));
  };

  // Mensagens que claramente são da conversa real
  const REAL_PATTERNS = [
    /gostaria de cancelar/i,
    /cancelar a assinatura/i,
    /motivo.*decisão|decisão.*motivo/i,
    /studio de pilates|box de cross/i,
    /unificamos|unificados/i,
    /me chamo .+ serei o responsável/i,
    /com quem eu falo/i,
    /pode me contar/i,
    /consigo lhe ajudar/i,
    /por enquanto é isso/i,
    /já preenchi/i,
    /cancelamento de uma das/i,
  ];

  const isRealConversation = (t) => REAL_PATTERNS.some(r => r.test(t));

  const allTexts = messages.map(m => (m.text || '').trim());

  // Separa textos reais de candidatos
  const realTexts = allTexts.filter(t => !isNoise(t) && isRealConversation(t));
  const otherTexts = allTexts.filter(t => !isNoise(t) && !isRealConversation(t));

  // Combina: reais primeiro, depois outros candidatos
  const candidates = [...realTexts, ...otherTexts];

  // Remove substrings duplicadas mantendo a versão mais longa
  const kept = [];
  const sorted = [...candidates].sort((a, b) => b.length - a.length);
  for (const t of sorted) {
    if (!kept.some(k => k.includes(t))) {
      kept.push(t);
    }
  }

  // Limita a 30 entradas para não estourar o contexto
  return kept.slice(0, 30).join('\n\n');
}

// ── Gemini API ────────────────────────────────────────────────────────────────
async function generateAISummary(messages) {
  const apiKey = getApiKey();
  if (!apiKey) {
    return '⚠️ Chave da API não configurada. Insira sua chave do Google Gemini acima e salve para ativar o resumo inteligente.';
  }

  const conversation = buildConversationText(messages);

  if (!conversation.trim()) {
    return 'Nenhum conteúdo de conversa para resumir.';
  }

  // Debug: loga o que está sendo enviado para a IA
  console.log('[Freshchat Capture] Conversa enviada para IA:\n', conversation);

  const prompt = `Você é um assistente de atendimento ao cliente. Abaixo estão os trechos de uma conversa extraída do Freshchat entre um cliente e um atendente. Escreva um resumo detalhado em um único parágrafo corrido, em português.

O resumo deve contar: qual foi o motivo do contato, o que o cliente relatou sobre sua situação, os detalhes que explicam a decisão do cliente, e como o atendente conduziu o atendimento.

Não mencione nomes de empresas, academias ou estabelecimentos. Não mencione envio de links ou formulários. Use apenas texto corrido, sem tópicos ou listas.

CONVERSA:
${conversation}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 2048, temperature: 0.3 }
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Erro HTTP ${response.status}`);
  }

  const data = await response.json();
  return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || 'Resumo não disponível.';
}

// ── Injeção do content script ─────────────────────────────────────────────────
async function injectContentScript(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return true;
  } catch (e) {
    console.error('Falha ao injetar content.js', e);
    return false;
  }
}

// ── Captura principal ─────────────────────────────────────────────────────────
async function captureFromCurrentTab() {
  const btn = document.getElementById('captureBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Capturando…';
  showStatus('🔍 Extraindo mensagens da conversa…', 'loading');
  setSummary('');
  setRawOutput('');

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) { showStatus('Nenhuma aba ativa encontrada.', 'error'); return; }

    let messages = null;
    try {
      const r = await chrome.tabs.sendMessage(tab.id, { type: 'freshchat-extract' });
      if (r?.ok) messages = r.messages;
    } catch (_) {
      if (await injectContentScript(tab.id)) {
        try {
          const r = await chrome.tabs.sendMessage(tab.id, { type: 'freshchat-extract' });
          if (r?.ok) messages = r.messages;
        } catch (e2) {
          showStatus('Não foi possível conectar. Recarregue a página e tente novamente.', 'error');
          return;
        }
      } else {
        showStatus('Erro ao injetar script. Abra a conversa no Freshchat e tente novamente.', 'error');
        return;
      }
    }

    if (!messages || messages.length === 0) {
      showStatus('Nenhuma mensagem capturada nesta página.', 'error');
      return;
    }

    await chrome.storage.local.set({ [STORAGE_KEY]: messages });
    setRawOutput(JSON.stringify(messages, null, 2));
    showStatus(`✅ ${messages.length} trecho(s) capturado(s). Gerando resumo com IA…`, 'loading');

    try {
      const summary = await generateAISummary(messages);
      setSummary(summary);
      showStatus('✅ Resumo gerado com sucesso!', 'success');
    } catch (aiErr) {
      setSummary(`⚠️ Erro ao gerar resumo:\n\n${aiErr.message}`);
      showStatus('Erro na IA. Verifique a chave.', 'error');
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<span class="btn-icon">📋</span> Capturar conversa';
  }
}

// ── Copiar ────────────────────────────────────────────────────────────────────
async function copyJson() {
  const { [STORAGE_KEY]: messages = [] } = await chrome.storage.local.get(STORAGE_KEY);
  try {
    await navigator.clipboard.writeText(JSON.stringify(messages, null, 2));
    showStatus('JSON copiado!', 'success');
    setTimeout(hideStatus, 2000);
  } catch (_) {
    showStatus('Não foi possível copiar automaticamente.', 'error');
  }
}
async function copySummary() {
  const text = document.getElementById('summary').value;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showStatus('Resumo copiado!', 'success');
    setTimeout(hideStatus, 2000);
  } catch (_) {
    showStatus('Não foi possível copiar o resumo.', 'error');
  }
}

// ── Collapsible ───────────────────────────────────────────────────────────────
function setupCollapsible() {
  const toggle = document.getElementById('toggleRaw');
  const area   = document.getElementById('output');
  toggle.addEventListener('click', () => {
    const open = !area.classList.contains('hidden');
    area.classList.toggle('hidden', open);
    toggle.querySelector('.chevron').classList.toggle('open', !open);
  });
}

// ── Init ──────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  await loadApiKey();
  setupCollapsible();

  const { [STORAGE_KEY]: messages = [] } = await chrome.storage.local.get(STORAGE_KEY);
  if (messages.length) {
    setRawOutput(JSON.stringify(messages, null, 2));
    setSummary('Clique em "Capturar conversa" para gerar um novo resumo com IA.');
  }

  document.getElementById('saveKeyBtn').addEventListener('click', saveApiKey);
  document.getElementById('captureBtn').addEventListener('click', captureFromCurrentTab);
  document.getElementById('copyBtn').addEventListener('click', copyJson);
  document.getElementById('copySummaryBtn').addEventListener('click', copySummary);
});
