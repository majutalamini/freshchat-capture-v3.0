(() => {
  const STORAGE_KEY = 'freshchatCaptureData';

  function cleanText(text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .replace(/\u00A0/g, ' ')
      .trim();
  }

  const NOISE_PATTERNS = [
    /^\d{1,2}:\d{2}\s?(AM|PM)?$/i,
    /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2},\s+\d{4}$/i,
    /^(reply|private note|sim|não|ok|exato|combinado)$/i,
    /registro de previsibilidade/i,
    /SLA policy/i,
    /resolved by/i,
    /marked as helpful/i,
    /select message template/i,
    /send dm|send template|reply to customer/i,
    /resolved in n1|ticket resolution job/i,
    /load more conversations/i,
    /fn canc|\bcanc\b|\. ?canc/i,
    /reply private note/i,
    /^https?:\/\//i,
    /avalie o meu atendimento|isso me ajuda muito/i,
    /poderia clicar em/i,
    /posso ajudar em algo mais/i,
    /qualquer dúvida sigo/i,
    /seu atendimento foi encerrado/i,
    /fique à vontade para nos chamar/i,
    /agradecemos a você pelo contato/i,
    /roteador.*resolução/i,
    /resolução enviada para fila/i,
    /registro de previsibilidade/i,
    /ativação e - csm/i,
    /whatsapp_\+/i,
    /created \d{2}/i,
    /^[a-z]{1,3}$/i,  // palavras muito curtas soltas
  ];

  function isNoise(text) {
    if (!text || text.length < 6) return true;
    return NOISE_PATTERNS.some(p => p.test(text));
  }

  function collectMessages() {
    const seen = new Set();
    const results = [];

    function tryAdd(text) {
      const t = cleanText(text);
      if (!t || isNoise(t) || seen.has(t)) return;
      // Ignora se já existe um texto maior que contém este
      for (const s of seen) {
        if (s.includes(t) && s.length > t.length + 10) return;
      }
      seen.add(t);
      results.push({ text: t, timestamp: new Date().toISOString(), source: 'freshchat-dom' });
    }

    // Tenta selectors do Freshchat do mais específico para o menos
    const selectors = [
      '[class*="message-content"]',
      '[class*="msg-content"]',
      '[class*="messageBody"]',
      '[class*="message_body"]',
      '[class*="bubble-content"]',
      '[class*="chat-bubble"]',
      '[class*="conversation-item__message"]',
      '[data-testid*="message-text"]',
      '[data-testid*="message-body"]',
      '.fc-message',
      '.conversation-message',
      'p[class*="message"]',
    ];

    let found = false;
    for (const selector of selectors) {
      const els = document.querySelectorAll(selector);
      if (els.length > 0) {
        found = true;
        els.forEach(el => tryAdd(el.innerText || el.textContent));
      }
    }

    // Fallback: varre o body linha a linha e pega blocos com conteúdo suficiente
    if (!found || results.length < 3) {
      const lines = document.body.innerText.split('\n').map(cleanText).filter(Boolean);

      // Junta linhas consecutivas que parecem parte da mesma mensagem
      let buffer = '';
      for (const line of lines) {
        if (isNoise(line)) {
          if (buffer.length > 10) tryAdd(buffer);
          buffer = '';
          continue;
        }
        // Linha longa: provável mensagem completa
        if (line.length > 60) {
          if (buffer) tryAdd(buffer);
          tryAdd(line);
          buffer = '';
        } else {
          buffer = buffer ? buffer + ' ' + line : line;
        }
      }
      if (buffer) tryAdd(buffer);
    }

    // Ordena por comprimento decrescente para priorizar mensagens completas
    results.sort((a, b) => b.text.length - a.text.length);

    return results;
  }

  function saveMessages(messages) {
    chrome.storage.local.set({ [STORAGE_KEY]: messages }, () => {
      try { chrome.runtime.sendMessage({ type: 'freshchat-captured', count: messages.length }); } catch (_) {}
    });
  }

  function extractAndSave() {
    const messages = collectMessages();
    saveMessages(messages);
    return messages;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'freshchat-extract') {
      const messages = extractAndSave();
      sendResponse({ ok: true, count: messages.length, messages });
      return true;
    }
  });

  const observer = new MutationObserver(() => {
    const messages = collectMessages();
    if (messages.length > 0) chrome.storage.local.set({ [STORAGE_KEY]: messages });
  });

  observer.observe(document.body || document.documentElement, {
    childList: true, subtree: true, characterData: true
  });

  extractAndSave();
})();
