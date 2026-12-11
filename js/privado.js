// ========================================================================
// js/privado.js - Bate-Papo Privado Efêmero 1 a 1 (Realtime Database)
// Arquitetura de Ligação Centralizada (conexoes_pv)
// Persistente durante navegação externa; encerra somente no X ou Logout.
// ========================================================================

import {
  ref,
  push,
  set,
  get,
  update,
  onValue,
  remove,
  onDisconnect
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-database.js";
import {
  doc,
  getDoc
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { auth, rtdb, db } from "./firebase-config.js";
import { showToast } from "./ui.js";
import {
  usuarioJaFoiDenunciado,
  usuarioEstaBloqueadoPorMim,
  bloquearUsuarioParaMim,
} from "./bloqueio.js";

const STORAGE_PV_KEY = "chatdf_pv_sessao_ativa";

let chatPrivadoAtivoId = null;
let ouvinteSessaoAtiva = null;
let ouvinteConvitesRecebidos = null;
let uidMonitoradoAtualmente = null;
let outroUsuarioData = null;
let totalMensagensVistas = 0;
let mensagensNaoLidas = 0;
let mensagensNovasScrollPendentes = 0;

const isSubfolder =
  window.location.pathname.includes("/salas/") ||
  window.location.pathname.includes("/uso/");
const DEFAULT_AVATAR = isSubfolder ? "../img/avatar.png" : "./img/avatar.png";

function getAvisoSegurancaHTML() {
  return `
    <div class="privado-aviso-seguranca">
      <i class="bi bi-shield-check"></i>
      <span>"Mensagens temporárias: o histórico some ao fechar no X. Nunca envie Pix, dinheiro ou dados pessoais. Chatdf nao se responsabiliza por mensagens trocadas neste espaço."</span>
    </div>
  `;
}

function obterChatId(uid1, uid2) {
  return [String(uid1).trim(), String(uid2).trim()].sort().join("_");
}

function salvarSessaoPvLocal(chatId, outroDados) {
  try {
    if (!chatId || !outroDados?.uid) return;
    sessionStorage.setItem(
      STORAGE_PV_KEY,
      JSON.stringify({
        chatId,
        outro: outroDados
      })
    );
  } catch (_) {}
}

function lerSessaoPvLocal() {
  try {
    const bruto = sessionStorage.getItem(STORAGE_PV_KEY);
    if (!bruto) return null;
    const parsed = JSON.parse(bruto);
    if (parsed?.chatId && parsed?.outro?.uid) return parsed;
  } catch (_) {}
  return null;
}

function limparSessaoPvLocal() {
  try {
    sessionStorage.removeItem(STORAGE_PV_KEY);
  } catch (_) {}
}

function sanitizarAvatarPv(foto) {
  if (!foto || typeof foto !== "string") return DEFAULT_AVATAR;
  const limpa = foto.trim();
  if (
    limpa === "img/avatar.png" ||
    limpa === "./img/avatar.png" ||
    limpa === "../img/avatar.png" ||
    limpa === "avatar.png" ||
    limpa === "/avatar.png"
  ) {
    return DEFAULT_AVATAR;
  }
  return limpa;
}

function sanitizarTexto(texto) {
  const div = document.createElement("div");
  div.textContent = texto;
  return div.innerHTML;
}

function normalizarUrlSegura(urlBruta) {
  const limpa = String(urlBruta || "").trim();
  const comProtocolo = /^https?:\/\//i.test(limpa) ? limpa : `https://${limpa}`;
  try {
    const parsed = new URL(comProtocolo);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function formatarMensagemComLinks(textoBruto) {
  const regexUrl = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  let resultado = "";
  let ultimoIndice = 0;
  let primeiroLinkValido = null;

  textoBruto.replace(regexUrl, (match, offset) => {
    resultado += sanitizarTexto(textoBruto.slice(ultimoIndice, offset));

    let urlLimpa = match;
    let pontuacaoFinal = "";
    while (/[.,!?;:)\]]$/.test(urlLimpa)) {
      pontuacaoFinal = urlLimpa.slice(-1) + pontuacaoFinal;
      urlLimpa = urlLimpa.slice(0, -1);
    }

    const parsed = normalizarUrlSegura(urlLimpa);
    if (parsed) {
      if (!primeiroLinkValido) primeiroLinkValido = parsed;
      const hrefSeguro = sanitizarTexto(parsed.href);
      const rotuloSeguro = sanitizarTexto(urlLimpa);
      resultado += `<a href="${hrefSeguro}" class="privado-link" target="_blank" rel="noopener noreferrer">${rotuloSeguro}</a>${sanitizarTexto(pontuacaoFinal)}`;
    } else {
      resultado += sanitizarTexto(match);
    }

    ultimoIndice = offset + match.length;
    return match;
  });

  resultado += sanitizarTexto(textoBruto.slice(ultimoIndice));

  let previewHtml = "";
  if (primeiroLinkValido) {
    const host = primeiroLinkValido.hostname.replace(/^www\./i, "");
    const caminhoBruto = `${primeiroLinkValido.pathname}${primeiroLinkValido.search}`;
    const caminhoLimpo =
      caminhoBruto && caminhoBruto !== "/"
        ? caminhoBruto.length > 42
          ? `${caminhoBruto.slice(0, 42)}...`
          : caminhoBruto
        : "Abrir link externo";

    let icone = "bi-box-arrow-up-right";
    let tagOrigem = host;

    if (host.includes("youtube.com") || host.includes("youtu.be")) {
      icone = "bi-play-btn-fill";
      tagOrigem = "YouTube";
    } else if (host.includes("instagram.com")) {
      icone = "bi-instagram";
      tagOrigem = "Instagram";
    }

    previewHtml = `
      <a href="${sanitizarTexto(primeiroLinkValido.href)}" class="privado-link-card" target="_blank" rel="noopener noreferrer">
        <span class="privado-link-icon"><i class="bi ${icone}"></i></span>
        <span class="privado-link-meta">
          <span class="privado-link-host">${sanitizarTexto(tagOrigem)}</span>
          <span class="privado-link-path">${sanitizarTexto(caminhoLimpo)}</span>
        </span>
      </a>
    `;
  }

  return { htmlTexto: resultado, previewHtml };
}

function usuarioEstaNoFinalDoScroll(corpo) {
  if (!corpo) return true;
  const distanciaDoFim = corpo.scrollHeight - corpo.scrollTop - corpo.clientHeight;
  return distanciaDoFim <= 48;
}

function atualizarBotaoIrParaFinal() {
  const corpo = document.getElementById("privadoCorpoMensagens");
  const btn = document.getElementById("privadoBtnScrollBottom");
  const badge = document.getElementById("privadoScrollBadge");
  if (!corpo || !btn) return;

  if (usuarioEstaNoFinalDoScroll(corpo)) {
    mensagensNovasScrollPendentes = 0;
    btn.classList.add("hidden");
    if (badge) {
      badge.textContent = "0";
      badge.classList.add("hidden");
    }
    return;
  }

  btn.classList.remove("hidden");
  if (badge) {
    if (mensagensNovasScrollPendentes > 0) {
      badge.textContent =
        mensagensNovasScrollPendentes > 99 ? "99+" : String(mensagensNovasScrollPendentes);
      badge.classList.remove("hidden");
    } else {
      badge.textContent = "0";
      badge.classList.add("hidden");
    }
  }
}

function rolarPrivadoParaFinal(suave = true) {
  const corpo = document.getElementById("privadoCorpoMensagens");
  if (!corpo) return;
  corpo.scrollTo({
    top: corpo.scrollHeight,
    behavior: suave ? "smooth" : "auto"
  });
  mensagensNovasScrollPendentes = 0;
  atualizarBotaoIrParaFinal();
}

// Atualiza a flag emPrivado no nó status/{uid} no Realtime Database
async function atualizarStatusEmPrivado(emPrivado) {
  const user = auth.currentUser;
  if (!user?.uid) return;

  try {
    const meuStatusRef = ref(rtdb, `status/${user.uid}`);
    await update(meuStatusRef, {
      emPrivado: Boolean(emPrivado),
      lastChanged: Date.now()
    });

    if (emPrivado) {
      onDisconnect(meuStatusRef).update({
        online: false,
        emPrivado: false,
        lastChanged: Date.now()
      });
    }
  } catch (err) {
    console.warn("Falha ao atualizar flag emPrivado:", err);
  }
}

// Busca a identidade oficial vinculada exclusivamente ao UID (Firestore -> RTDB -> Fallback)
async function buscarPerfilOficialPorUid(uid, fallbackNome = "Usuário", fallbackAvatar = DEFAULT_AVATAR) {
  if (!uid) {
    return {
      uid: "",
      nome: fallbackNome || "Usuário",
      avatar: sanitizarAvatarPv(fallbackAvatar)
    };
  }

  try {
    const userSnap = await getDoc(doc(db, "users", uid));
    if (userSnap.exists()) {
      const dados = userSnap.data() || {};
      return {
        uid,
        nome: dados.nome || fallbackNome || "Usuário",
        avatar: sanitizarAvatarPv(dados.foto || fallbackAvatar)
      };
    }
  } catch (_) {}

  try {
    const statusSnap = await get(ref(rtdb, `status/${uid}`));
    if (statusSnap.exists()) {
      const statusData = statusSnap.val() || {};
      return {
        uid,
        nome: statusData.name || fallbackNome || "Usuário",
        avatar: sanitizarAvatarPv(statusData.avatar || fallbackAvatar)
      };
    }
  } catch (_) {}

  return {
    uid,
    nome: fallbackNome || "Usuário",
    avatar: sanitizarAvatarPv(fallbackAvatar)
  };
}

function atualizarBadgeNaoLidas() {
  const badge = document.getElementById("privadoUnreadBadge");
  if (!badge) return;

  if (mensagensNaoLidas > 0) {
    badge.textContent = mensagensNaoLidas > 99 ? "99+" : String(mensagensNaoLidas);
    badge.classList.remove("hidden");
  } else {
    badge.textContent = "0";
    badge.classList.add("hidden");
  }
}

function sincronizarMensagensRecebidas(mensagensObj) {
  const corpo = document.getElementById("privadoCorpoMensagens");
  const container = document.getElementById("containerChatPrivado");
  if (!corpo || !mensagensObj) return;

  const lista = Object.values(mensagensObj).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  const estaMinimizado =
    container?.classList.contains("minimizado") ||
    container?.classList.contains("hidden");
  const meuUid = auth.currentUser?.uid || window.appState?.currentUser?.uid;
  const scrollAnterior = corpo.scrollTop;
  const estavaNoFinal = totalMensagensVistas === 0 || usuarioEstaNoFinalDoScroll(corpo);
  let chegouNovaMinha = false;

  if (lista.length > totalMensagensVistas) {
    const novas = lista.slice(totalMensagensVistas);
    const recebidasDeOutro = novas.filter((m) => m.senderId && m.senderId !== meuUid).length;
    chegouNovaMinha = novas.some((m) => m.senderId === meuUid);

    if (estaMinimizado) {
      if (recebidasDeOutro > 0) {
        mensagensNaoLidas += recebidasDeOutro;
        atualizarBadgeNaoLidas();
      }
    } else {
      mensagensNaoLidas = 0;
      atualizarBadgeNaoLidas();

      if (!estavaNoFinal && recebidasDeOutro > 0 && !chegouNovaMinha) {
        mensagensNovasScrollPendentes += recebidasDeOutro;
      }
    }
  }
totalMensagensVistas = lista.length;

  corpo.innerHTML = getAvisoSegurancaHTML();
  lista.forEach((msg) => {

    renderizarMensagemPrivada(msg);
  });

  if (estavaNoFinal || chegouNovaMinha || estaMinimizado) {
    corpo.scrollTop = corpo.scrollHeight;
    mensagensNovasScrollPendentes = 0;
  } else {
    corpo.scrollTop = scrollAnterior;
  }

  atualizarBotaoIrParaFinal();
}

function injetarDOMPrivado() {
  if (document.getElementById("containerChatPrivado")) return;
  if (!document.body) return;
  const html = `
    <!-- Fundo escuro do Bottom Sheet -->
    <div id="privadoBackdrop" class="privado-backdrop hidden"></div>

    <!-- Janela Bottom Sheet do Chat Privado -->
    <div id="containerChatPrivado" class="privado-flutuante hidden">
      <!-- Barra para puxar para baixo no telemóvel -->
      <div class="privado-drag-indicator">
        <div class="privado-drag-handle"></div>
      </div>
      <div class="privado-header">
        <span id="privadoUnreadBadge" class="privado-unread-badge hidden">0</span>
        <div class="privado-user-info">
          <img id="privadoAvatar" src="${DEFAULT_AVATAR}" class="privado-avatar" alt="Avatar">
          <div class="privado-user-detalhes">
            <span id="privadoNome" class="privado-nome">Usuário</span>
            <span class="privado-status">Privado temporário</span>
          </div>
        </div>
  <div class="privado-header-actions">
          <button type="button" id="btnDenunciarPrivado" class="privado-btn-header" title="Opções de segurança">
            <i class="bi bi-flag-fill"></i>
          </button>
          <button type="button" id="btnMinimizarPrivado" class="privado-btn-header" title="Minimizar">
            <i class="bi bi-dash-lg"></i>
          </button>
          <button type="button" id="btnFecharPrivado" class="privado-btn-header" title="Encerrar conversa">
            <i class="bi bi-x-lg"></i>
          </button>
        </div>
      </div>

      <!-- Mini-menu flutuante de Bloqueio e Denúncia -->
      <div id="privadoMenuAcoes" class="privado-menu-acoes hidden">
        <button type="button" id="btnPvAcaoBloquear" class="privado-menu-item">
          <i class="bi bi-slash-circle"></i>
          <span>Bloquear usuário</span>
        </button>
        <div class="privado-menu-divisor"></div>
        <button type="button" id="btnPvAcaoDenunciar" class="privado-menu-item danger">
          <i class="bi bi-exclamation-circle"></i>
          <span>Denunciar</span>
        </button>
      </div>

      <div id="privadoCorpoMensagens" class="privado-mensagens">
        ${getAvisoSegurancaHTML()}
      </div>

      <button type="button" id="privadoBtnScrollBottom" class="privado-scroll-bottom hidden" title="Ir para o final">
    
        <span id="privadoScrollBadge" class="privado-scroll-badge hidden">0</span>
        <i class="bi bi-chevron-down"></i>
      </button>

<form id="privadoFormEnvio" class="privado-input-area">
        <textarea id="privadoInputMsg" rows="1" placeholder="Mensagem privada..." maxlength="500" autocomplete="off"></textarea>
        <button type="submit" id="privadoBtnEnviar" title="Enviar">
          <i class="bi bi-send-fill"></i>
        </button>
      </form>
    </div>

    <!-- Modal de Convite de Privado -->
    <div id="modalSolicitacaoPrivado" class="modal-solicitacao-pv hidden">
      <div class="card-solicitacao-pv">
        <div class="solicitacao-avatar-wrap">
          <img id="solicitacaoAvatar" src="${DEFAULT_AVATAR}" alt="Avatar">
        </div>
        <h5 id="solicitacaoTitulo">Convite de Privado</h5>
        <p id="solicitacaoTexto">Um usuário quer conversar com você no privado.</p>
        <div class="solicitacao-acoes">
          <button type="button" id="btnRecusarPrivado" class="btn-recusar-pv">Recusar</button>
          <button type="button" id="btnAceitarPrivado" class="btn-aceitar-pv">Conversar</button>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML("beforeend", html);
  configurarEventosDOM();
}

function configurarEventosDOM() {
  const container = document.getElementById("containerChatPrivado");
  const corpoMensagens = document.getElementById("privadoCorpoMensagens");
  const btnScrollBottom = document.getElementById("privadoBtnScrollBottom");
const form = document.getElementById("privadoFormEnvio");
  const input = document.getElementById("privadoInputMsg");
  const btnDenunciar = document.getElementById("btnDenunciarPrivado");
  const btnFechar = document.getElementById("btnFecharPrivado");
  const btnMinimizar = document.getElementById("btnMinimizarPrivado");
  const btnEnviar = document.getElementById("privadoBtnEnviar");

  let suprimirProximoClickGlobal = false;

  corpoMensagens?.addEventListener("scroll", () => {
    atualizarBotaoIrParaFinal();
  }, { passive: true });

  btnScrollBottom?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    rolarPrivadoParaFinal(true);
  });

  // Mata qualquer click sintetizado pelo mobile na fase de captura antes de chegar nas mensagens do chat
  document.addEventListener("click", (e) => {
    if (!suprimirProximoClickGlobal) return;
    suprimirProximoClickGlobal = false;

    if (e.target.closest("#btnFecharPrivado")) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }, true);

  container?.addEventListener("click", (e) => {
    e.stopPropagation();
  });
  container?.addEventListener("mousedown", (e) => {
    e.stopPropagation();
  });

  const resetarPosicaoArrasto = () => {
    if (!container) return;
    container.style.removeProperty("left");
    container.style.removeProperty("top");
    container.style.removeProperty("bottom");
    container.style.removeProperty("right");
    container.style.removeProperty("transform");
    container.classList.remove("arrastando");
  };

const ajustarAlturaTextareaPrivado = () => {
    if (!input) return;
    input.style.height = "auto";
    const alturaMaxima = 74;
    const novaAltura = Math.min(input.scrollHeight, alturaMaxima);
    input.style.height = `${novaAltura}px`;
    input.style.overflowY = input.scrollHeight > alturaMaxima ? "auto" : "hidden";
  };

  input?.addEventListener("input", ajustarAlturaTextareaPrivado);

  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && window.innerWidth > 576) {
      e.preventDefault();
      processarEnvioPrivado();
    }
  });

  const processarEnvioPrivado = () => {
    const texto = input?.value.trim();
    if (!texto || !chatPrivadoAtivoId) return;

    enviarMensagemPrivada(texto);
    input.value = "";
    ajustarAlturaTextareaPrivado();
    input.focus({ preventScroll: true });
  };

  btnEnviar?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    processarEnvioPrivado();
  });

  btnEnviar?.addEventListener("click", (e) => {
    e.preventDefault();
    processarEnvioPrivado();
  });

  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopPropagation();
    processarEnvioPrivado();
  });

  let confirmarFechamentoTimer = null;

  btnFechar?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (!btnFechar.classList.contains("confirmando-fechar")) {
      btnFechar.classList.add("confirmando-fechar");
      showToast("Toque no X novamente para apagar e sair.");

      clearTimeout(confirmarFechamentoTimer);
      confirmarFechamentoTimer = setTimeout(() => {
        btnFechar.classList.remove("confirmando-fechar");
      }, 3000);
      return;
    }

    clearTimeout(confirmarFechamentoTimer);
    btnFechar.classList.remove("confirmando-fechar");
    resetarPosicaoArrasto();
    encerrarChatPrivado(true);
  });

const menuAcoes = document.getElementById("privadoMenuAcoes");
  const btnPvAcaoBloquear = document.getElementById("btnPvAcaoBloquear");
  const btnPvAcaoDenunciar = document.getElementById("btnPvAcaoDenunciar");

  const fecharMenuAcoesPv = () => {
    menuAcoes?.classList.add("hidden");
  };

  btnDenunciar?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    menuAcoes?.classList.toggle("hidden");
  });

  // Fecha o mini-menu ao clicar em qualquer outro ponto da janela ou da tela
  container?.addEventListener("click", (e) => {
    if (!e.target.closest("#privadoMenuAcoes") && !e.target.closest("#btnDenunciarPrivado")) {
      fecharMenuAcoesPv();
    }
  });
  document.addEventListener("click", fecharMenuAcoesPv);

  // Opção 1: Bloquear usuário (somente para quem bloqueou)
  btnPvAcaoBloquear?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    fecharMenuAcoesPv();

    const user = auth.currentUser;
    if (!user) {
      showToast("Você precisa estar logado para bloquear.");
      return;
    }

    const alvoUid = outroUsuarioData?.uid;
    const alvoNome = outroUsuarioData?.nome || "Usuário";
    if (!alvoUid) {
      showToast("Não foi possível identificar o usuário.");
      return;
    }

    const bloqueou = await bloquearUsuarioParaMim(alvoUid);
    if (bloqueou) {
      showToast(`${alvoNome} foi bloqueado para você.`);
      encerrarChatPrivado(true);
    } else {
      showToast("Não foi possível bloquear este usuário agora.");
    }
  });

  // Opção 2: Denunciar (abre o modal único existente em bloqueio.js)
  btnPvAcaoDenunciar?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    fecharMenuAcoesPv();

    const user = auth.currentUser;
    if (!user) {
      showToast("Você precisa estar logado para denunciar.");
      return;
    }

    const alvoUid = outroUsuarioData?.uid;
    if (!alvoUid) {
      showToast("Não foi possível identificar o usuário.");
      return;
    }

    const jaDenunciou = await usuarioJaFoiDenunciado(alvoUid);
    if (jaDenunciou) {
      showToast("Você já denunciou este usuário.");
      encerrarChatPrivado(true);
      return;
    }

    const reportBtn = document.getElementById("reportUserBtn");
    if (reportBtn) {
      reportBtn.setAttribute("data-target-uid", alvoUid);
    }
    if (window.appState) {
      window.appState.currentViewedProfileId = alvoUid;
    }

const modalDenuncia =
      document.getElementById("reportUserModal") ||
      document.getElementById("reportModal");
    if (modalDenuncia) {
      resetarPosicaoArrasto();
      container?.classList.add("minimizado");
      modalDenuncia.dataset.origemDenuncia = "chat_privado";
      modalDenuncia.classList.remove("hidden");
      modalDenuncia.style.display = "flex";
    }
  });


  btnMinimizar?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    resetarPosicaoArrasto();
    container?.classList.toggle("minimizado");
  });

  const mainInput = document.getElementById("messageInput");
  if (mainInput) {
    mainInput.addEventListener("focus", () => {
      if (container && !container.classList.contains("hidden") && !container.classList.contains("minimizado")) {
        resetarPosicaoArrasto();
        container.classList.add("minimizado");
      }
    });
  }

  // Arrasto quando minimizado
  let isDragging = false;
  let hasMoved = false;
  let startX = 0;
  let startY = 0;
  let initialLeft = 0;
  let initialTop = 0;

 const onPointerDown = (e) => {
    if (!container || !container.classList.contains("minimizado")) return;
    if (
      e.target.closest("#btnFecharPrivado") ||
      e.target.closest("#btnMinimizarPrivado") ||
      e.target.closest("#btnDenunciarPrivado")
    ) return;

    isDragging = true;
    hasMoved = false;
    startX = e.clientX;
    startY = e.clientY;

    const rect = container.getBoundingClientRect();
    initialLeft = rect.left;
    initialTop = rect.top;

    container.style.bottom = "auto";
    container.style.right = "auto";
    container.style.left = `${initialLeft}px`;
    container.style.top = `${initialTop}px`;
    container.style.transform = "none";

    try {
      container.setPointerCapture(e.pointerId);
    } catch (_) {}
  };

  const onPointerMove = (e) => {
    if (!isDragging || !container || !container.classList.contains("minimizado")) return;

    const deltaX = e.clientX - startX;
    const deltaY = e.clientY - startY;

    if (!hasMoved && (Math.abs(deltaX) > 6 || Math.abs(deltaY) > 6)) {
      hasMoved = true;
      container.classList.add("arrastando");
    }

    if (hasMoved) {
      let newLeft = initialLeft + deltaX;
      let newTop = initialTop + deltaY;

      const maxLeft = window.innerWidth - container.offsetWidth - 8;
      const maxTop = window.innerHeight - container.offsetHeight - 8;

      newLeft = Math.max(8, Math.min(newLeft, maxLeft));
      newTop = Math.max(8, Math.min(newTop, maxTop));

      container.style.left = `${newLeft}px`;
      container.style.top = `${newTop}px`;
    }
  };

  const onPointerUp = (e) => {
    if (!isDragging) return;
    isDragging = false;
    container?.classList.remove("arrastando");

    try {
      if (container && container.hasPointerCapture(e.pointerId)) {
        container.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}

    if (container && container.classList.contains("minimizado")) {
      suprimirProximoClickGlobal = true;
      setTimeout(() => {
        suprimirProximoClickGlobal = false;
      }, 350);

      if (!hasMoved) {
        resetarPosicaoArrasto();
        container.classList.remove("minimizado");
        mensagensNaoLidas = 0;
        atualizarBadgeNaoLidas();
        rolarPrivadoParaFinal(false);
      }
    }
  };

  container?.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);

  // Gesto mobile para recolher
  let sheetStartY = 0;
  let isDraggingSheet = false;
  let podePuxarJanela = false;

container?.addEventListener("touchstart", (e) => {
    if (container.classList.contains("minimizado") || window.innerWidth > 576) return;
    if (e.target.closest("input") || e.target.closest("textarea") || e.target.closest("button") || e.target.closest("#btnFecharPrivado")) return;

    const corpoMsg = document.getElementById("privadoCorpoMensagens");
    if (corpoMsg && e.target.closest("#privadoCorpoMensagens")) {
      if (corpoMsg.scrollTop > 5) return;
    }

    podePuxarJanela = true;
    isDraggingSheet = true;
    sheetStartY = e.touches[0].clientY;
    container.style.transition = "none";
  }, { passive: true });

  window.addEventListener("touchmove", (e) => {
    if (!isDraggingSheet || !podePuxarJanela || container.classList.contains("minimizado")) return;

    const currentY = e.touches[0].clientY;
    const deltaY = currentY - sheetStartY;

    if (deltaY > 0) {
      if (e.cancelable) e.preventDefault();
      container.style.transform = `translateY(${deltaY}px)`;
    }
  }, { passive: false });

  const finalizarGestoSheet = (e) => {
    if (!isDraggingSheet) return;
    isDraggingSheet = false;
    podePuxarJanela = false;

    const endY = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0].clientY : sheetStartY;
    const deltaY = endY - sheetStartY;

    container.style.transition = "transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)";

    if (deltaY > 60) {
      resetarPosicaoArrasto();
      container.classList.add("minimizado");
    } else {
      container.style.transform = "none";
    }
  };

  window.addEventListener("touchend", finalizarGestoSheet);
  window.addEventListener("touchcancel", finalizarGestoSheet);
}

async function enviarMensagemPrivada(texto) {
  const user = auth.currentUser;
  if (!user || !chatPrivadoAtivoId) return;

  try {
    const mensagensRef = ref(rtdb, `conexoes_pv/${chatPrivadoAtivoId}/mensagens`);
    const novaMsgRef = push(mensagensRef);

    await set(novaMsgRef, {
      senderId: user.uid,
      text: texto,
      timestamp: Date.now()
    });
  } catch (err) {
    console.error("Erro ao enviar mensagem privada:", err);
    showToast("Erro ao entregar mensagem privada.");
  }
}

function renderizarMensagemPrivada(msgData) {
  const corpo = document.getElementById("privadoCorpoMensagens");
  if (!corpo) return;

  const user = auth.currentUser;
  const isMinha = user && msgData.senderId === user.uid;

  const d = new Date(msgData.timestamp || Date.now());
  const hora = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const { htmlTexto, previewHtml } = formatarMensagemComLinks(msgData.text || "");

  const div = document.createElement("div");
  div.className = `privado-balao ${isMinha ? "enviada" : "recebida"}`;
  div.innerHTML = `
    <span class="privado-texto">${htmlTexto}</span>
    ${previewHtml}
    <span class="privado-hora">${hora}</span>
  `;

  corpo.appendChild(div);
}

function abrirJanelaPrivadoVisual(avatar, nome) {
  injetarDOMPrivado();
  const container = document.getElementById("containerChatPrivado");
  const avatarEl = document.getElementById("privadoAvatar");
  const nomeEl = document.getElementById("privadoNome");
  const corpo = document.getElementById("privadoCorpoMensagens");

  if (avatarEl) {
    avatarEl.onerror = () => {
      avatarEl.src = DEFAULT_AVATAR;
    };
    avatarEl.src = sanitizarAvatarPv(avatar);
  }
if (nomeEl) nomeEl.textContent = nome || "Usuário";
  if (corpo) {
    corpo.innerHTML = getAvisoSegurancaHTML();
  }

  totalMensagensVistas = 0;
  mensagensNaoLidas = 0;
  mensagensNovasScrollPendentes = 0;
  atualizarBadgeNaoLidas();
  atualizarBotaoIrParaFinal();

  container?.classList.remove("hidden", "minimizado");
}

function fecharJanelaPrivadoVisual() {
  const container = document.getElementById("containerChatPrivado");
  if (container) {
    container.classList.add("hidden");
    container.classList.remove("minimizado");
    container.style.removeProperty("left");
    container.style.removeProperty("top");
    container.style.removeProperty("bottom");
    container.style.removeProperty("right");
    container.style.removeProperty("transform");
  }

const corpo = document.getElementById("privadoCorpoMensagens");
  if (corpo) {
    corpo.innerHTML = getAvisoSegurancaHTML();
  }

  mensagensNovasScrollPendentes = 0;
  atualizarBotaoIrParaFinal();
}

function desconectarOuvinteSessao() {
  if (typeof ouvinteSessaoAtiva === "function") {
    ouvinteSessaoAtiva();
  }
  ouvinteSessaoAtiva = null;
}

function desconectarOuvinteConvites() {
  if (typeof ouvinteConvitesRecebidos === "function") {
    ouvinteConvitesRecebidos();
  }
  ouvinteConvitesRecebidos = null;
  uidMonitoradoAtualmente = null;
}

// Reconecta automaticamente à sessão ativa caso o usuário tenha aberto link externo ou recarregado a aba
async function restaurarSessaoPrivadaSeExistir(meuUid) {
  if (!meuUid) return;
  const salva = lerSessaoPvLocal();
  if (!salva || !salva.chatId.includes(meuUid)) return;

  try {
    const sessaoRef = ref(rtdb, `conexoes_pv/${salva.chatId}`);
    const snap = await get(sessaoRef);
    const dados = snap.exists() ? snap.val() : null;

    if (!dados || dados.status !== "ativa") {
      limparSessaoPvLocal();
      return;
    }

    desconectarOuvinteSessao();
    chatPrivadoAtivoId = salva.chatId;

    const perfilOutro = await buscarPerfilOficialPorUid(
      salva.outro.uid,
      salva.outro.nome,
      salva.outro.avatar
    );
    outroUsuarioData = {
      uid: salva.outro.uid,
      nome: perfilOutro.nome || salva.outro.nome || "Usuário",
      avatar: sanitizarAvatarPv(perfilOutro.avatar || salva.outro.avatar)
    };
    salvarSessaoPvLocal(salva.chatId, outroUsuarioData);

    await atualizarStatusEmPrivado(true);
    abrirJanelaPrivadoVisual(outroUsuarioData.avatar, outroUsuarioData.nome);

    if (dados.mensagens) {
      sincronizarMensagensRecebidas(dados.mensagens);
    }

    ouvinteSessaoAtiva = onValue(sessaoRef, (snapshot) => {
      if (chatPrivadoAtivoId !== salva.chatId) return;
      const atual = snapshot.val();

      if (!atual) {
        showToast("A conversa privada foi encerrada.");
        encerrarChatPrivado(false);
        return;
      }

      if (atual.mensagens) {
        sincronizarMensagensRecebidas(atual.mensagens);
      }
    });
  } catch (err) {
    console.warn("Falha ao restaurar sessão privada:", err);
  }
}

// =========================================================================
// INICIAR CONVERSA PRIVADA (REMETENTE SOLICITA A LIGAÇÃO PELO UID)
// =========================================================================
export async function iniciarConversaPrivada(outroUid, outroNome, outroAvatar) {
  const user = auth.currentUser;
  if (!user) {
    showToast("Faça login para conversar no privado.");
    return;
  }

  const alvoUid = String(outroUid || "").trim();
  if (!alvoUid) {
    showToast("Usuário inválido para conversa privada.");
    return;
  }
if (user.uid === alvoUid) {
    showToast("Você não pode abrir privado com você mesmo.");
    return;
  }

  const estaBloqueado = await usuarioEstaBloqueadoPorMim(alvoUid);
  if (estaBloqueado) {
    showToast("Você bloqueou este usuário.");
    return;
  }

  const wrapper = document.getElementById("message-input-wrapper");

  if (wrapper && wrapper.classList.contains("profile-locked")) {
    showToast("Complete seu perfil para chamar no privado.");
    document.dispatchEvent(new CustomEvent("chatdf:open-profile"));
    return;
  }

  const novoChatId = obterChatId(user.uid, alvoUid);
  const janelaAberta =
    document.getElementById("containerChatPrivado")?.classList.contains("hidden") === false;

  // Só bloqueia se realmente houver uma conversa aberta na tela
  if (chatPrivadoAtivoId && chatPrivadoAtivoId !== novoChatId && janelaAberta) {
    showToast("Feche a conversa atual no 'X' para iniciar outra.");
    return;
  }

  // BLOQUEIO INSTANTÂNEO: Verifica se o alvo está online e disponível em status/{alvoUid}
  try {
    const statusAlvoSnap = await get(ref(rtdb, `status/${alvoUid}`));
    const statusAlvo = statusAlvoSnap.exists() ? statusAlvoSnap.val() || {} : null;
    const agora = Date.now();
    const estaOnline =
      statusAlvo &&
      (statusAlvo.online === true || statusAlvo.online === "true") &&
      (!statusAlvo.lastChanged || agora - statusAlvo.lastChanged < 120000);

    if (!estaOnline) {
      const nomeOffline = statusAlvo?.name || outroNome || "Este usuário";
      showToast(`${nomeOffline} não está online no momento.`);
      return;
    }

    if (statusAlvo.emPrivado === true) {
      const nomeOcupado = statusAlvo.name || outroNome || "Este usuário";
      showToast(`${nomeOcupado} já está em uma conversa privada no momento.`);
      return;
    }
  } catch (err) {
    console.warn("Não foi possível verificar status online/emPrivado:", err);
  }

  // Se havia uma chamada anterior pendente sem janela aberta, limpa antes de iniciar a nova
  if (chatPrivadoAtivoId && chatPrivadoAtivoId !== novoChatId && !janelaAberta) {
    const antigoChatId = chatPrivadoAtivoId;
    const antigoAlvoUid = outroUsuarioData?.uid;
    desconectarOuvinteSessao();
    remove(ref(rtdb, `conexoes_pv/${antigoChatId}`)).catch(() => {});
    if (antigoAlvoUid) {
      remove(ref(rtdb, `solicitacoes_pv/${antigoAlvoUid}/${user.uid}`)).catch(() => {});
    }
    chatPrivadoAtivoId = null;
  }

  injetarDOMPrivado();
  desconectarOuvinteSessao();

  chatPrivadoAtivoId = novoChatId;

  const meuNomeReal =
    window.__currentProfileData?.nome ||
    window.appState?.currentUser?.nome ||
    user.displayName ||
    "Usuário";

  const meuAvatarReal = sanitizarAvatarPv(
    window.__currentProfileData?.foto ||
    window.appState?.currentUser?.foto ||
    user.photoURL ||
    DEFAULT_AVATAR
  );

  // Busca a identidade oficial do destinatário vinculada ao UID dele
  const perfilAlvo = await buscarPerfilOficialPorUid(alvoUid, outroNome, outroAvatar);
  outroUsuarioData = {
    uid: alvoUid,
    nome: perfilAlvo.nome || outroNome || "Usuário",
    avatar: sanitizarAvatarPv(perfilAlvo.avatar || outroAvatar)
  };

  const sessaoRef = ref(rtdb, `conexoes_pv/${novoChatId}`);
  const solicitacaoRef = ref(rtdb, `solicitacoes_pv/${alvoUid}/${user.uid}`);

  // Regista o nó da sessão com UIDs e dados reais
  await set(sessaoRef, {
    remetenteUid: user.uid,
    remetenteNome: meuNomeReal,
    remetenteAvatar: meuAvatarReal,
    destinatarioUid: alvoUid,
    status: "aguardando",
    timestamp: Date.now()
  });

  // Envia o convite para a caixa exclusiva do destinatário
  await set(solicitacaoRef, {
    chatId: novoChatId,
    remetenteUid: user.uid,
    remetenteNome: meuNomeReal,
    remetenteAvatar: meuAvatarReal,
    status: "aguardando",
    timestamp: Date.now()
  });

  // Limpa apenas o convite pendente se cair antes de aceitar; a sessão ativa só fecha no X ou Logout
  onDisconnect(solicitacaoRef).remove();

  showToast(`Chamando ${outroUsuarioData.nome} no privado...`);

  // O remetente escuta exclusivamente o túnel matemático do par (UID_menor_UID_maior)
  ouvinteSessaoAtiva = onValue(sessaoRef, (snapshot) => {
    if (chatPrivadoAtivoId !== novoChatId) return;
    const dados = snapshot.val();

    // Se o nó foi apagado (encerramento explícito no X ou Logout do outro usuário)
    if (!dados) {
      if (document.getElementById("containerChatPrivado")?.classList.contains("hidden") === false) {
        showToast("A conversa privada foi encerrada.");
      }
      encerrarChatPrivado(false);
      return;
    }

    // Validação estrita: garante que o túnel pertence exatamente a este par de UIDs
    if (dados.remetenteUid !== user.uid || dados.destinatarioUid !== alvoUid) {
      return;
    }

    // 1. Destinatário recusou ou estava ocupado
    if (dados.status === "recusada" || dados.status === "ocupado") {
      const msgStatus =
        dados.status === "ocupado"
          ? `${outroUsuarioData?.nome || "O usuário"} já está em uma conversa privada no momento.`
          : `${outroUsuarioData?.nome || "O usuário"} não aceitou a conversa.`;
      showToast(msgStatus);
      desconectarOuvinteSessao();
      remove(sessaoRef).catch(() => {});
      encerrarChatPrivado(false);
      return;
    }

    // 2. Destinatário aceitou a conversa: marca meu emPrivado = true, salva sessão local e abre janela
    if (dados.status === "ativa") {
      salvarSessaoPvLocal(novoChatId, outroUsuarioData);
      const container = document.getElementById("containerChatPrivado");
      if (container && container.classList.contains("hidden")) {
        atualizarStatusEmPrivado(true);
        abrirJanelaPrivadoVisual(outroUsuarioData.avatar, outroUsuarioData.nome);
      }

      if (dados.mensagens) {
        sincronizarMensagensRecebidas(dados.mensagens);
      }
    }
  });
}

// =========================================================================
// MONITORAR CONVITES RECEBIDOS (CAIXA EXCLUSIVA DO MEU UID)
// =========================================================================
export function monitorarSolicitacoesRecebidas(meuUid) {
  if (!meuUid) return;
  if (uidMonitoradoAtualmente === meuUid && typeof ouvinteConvitesRecebidos === "function") {
    return;
  }

  desconectarOuvinteConvites();
  uidMonitoradoAtualmente = meuUid;

  const minhaCaixaRef = ref(rtdb, `solicitacoes_pv/${meuUid}`);

  ouvinteConvitesRecebidos = onValue(minhaCaixaRef, async (snapshot) => {
    const dados = snapshot.val();
    const modal = document.getElementById("modalSolicitacaoPrivado");

    if (!dados) {
      modal?.classList.add("hidden");
      return;
    }

    const agora = Date.now();
    const pendentes = [];

    Object.entries(dados).forEach(([chaveUid, item]) => {
      if (!item || item.status !== "aguardando") return;

      // Remove automaticamente convites expirados (mais de 45 segundos)
      if (item.timestamp && agora - item.timestamp > 45000) {
        remove(ref(rtdb, `solicitacoes_pv/${meuUid}/${chaveUid}`)).catch(() => {});
        return;
      }

      // Trava de Ocupado: se já estou conversando com outra pessoa, recusa automaticamente antes de abrir na tela
      const chatIdCandidato = obterChatId(meuUid, chaveUid);
      const janelaAberta =
        document.getElementById("containerChatPrivado")?.classList.contains("hidden") === false;

      if (chatPrivadoAtivoId && chatPrivadoAtivoId !== chatIdCandidato && janelaAberta) {
        remove(ref(rtdb, `solicitacoes_pv/${meuUid}/${chaveUid}`)).catch(() => {});
        update(ref(rtdb, `conexoes_pv/${chatIdCandidato}`), { status: "ocupado" }).catch(() => {});
        return;
      }

      pendentes.push([chaveUid, item]);
    });

    if (!pendentes.length) {
      modal?.classList.add("hidden");
      return;
    }

    // Ordena pelo timestamp mais recente
  // Ordena pelo timestamp mais recente
    pendentes.sort((a, b) => (a[1].timestamp || 0) - (b[1].timestamp || 0));
    const [remetenteUid, conviteRaw] = pendentes[pendentes.length - 1];
    const chatId = obterChatId(meuUid, remetenteUid);

    // Bloqueia silenciosamente convites vindos de usuários já denunciados por você
// Bloqueia silenciosamente convites vindos de usuários bloqueados ou denunciados por você
    const remetenteBloqueado =
      (await usuarioEstaBloqueadoPorMim(remetenteUid)) ||
      (await usuarioJaFoiDenunciado(remetenteUid));
    if (remetenteBloqueado) {
      remove(ref(rtdb, `solicitacoes_pv/${meuUid}/${remetenteUid}`)).catch(() => {});
      update(ref(rtdb, `conexoes_pv/${chatId}`), { status: "recusada" }).catch(() => {});
      return;
    }

    // Consulta a identidade oficial pelo UID usando os dados do convite como fallback seguro
    const perfilRemetente = await buscarPerfilOficialPorUid(
      remetenteUid,
      conviteRaw?.remetenteNome || "Usuário",
      conviteRaw?.remetenteAvatar || DEFAULT_AVATAR
    );

    // Revalida após a consulta assíncrona se o usuário não entrou em outra conversa nesse meio tempo
    const janelaAindaAberta =
      document.getElementById("containerChatPrivado")?.classList.contains("hidden") === false;
    if (chatPrivadoAtivoId && chatPrivadoAtivoId !== chatId && janelaAindaAberta) {
      return;
    }

    exibirModalConvite(chatId, perfilRemetente);
  });
}

function exibirModalConvite(chatId, perfilRemetente) {
  injetarDOMPrivado();

  const modal = document.getElementById("modalSolicitacaoPrivado");
  const avatar = document.getElementById("solicitacaoAvatar");
  const titulo = document.getElementById("solicitacaoTitulo");
  const texto = document.getElementById("solicitacaoTexto");
  const btnAceitar = document.getElementById("btnAceitarPrivado");
  const btnRecusar = document.getElementById("btnRecusarPrivado");

  if (!modal) return;

  if (avatar) {
    avatar.onerror = () => {
      avatar.src = DEFAULT_AVATAR;
    };
    avatar.src = sanitizarAvatarPv(perfilRemetente.avatar);
  }
  if (titulo) titulo.textContent = perfilRemetente.nome || "Usuário";
  if (texto) texto.textContent = `${perfilRemetente.nome || "Usuário"} chamou você para uma conversa privada.`;

  modal.classList.remove("hidden");

  // AÇÃO AO CLICAR EM CONVERSAR (ACEITAR)
  btnAceitar.onclick = async () => {
    modal.classList.add("hidden");
    const user = auth.currentUser;
    if (!user) return;

    // Limpa o convite da caixa de entrada
    remove(ref(rtdb, `solicitacoes_pv/${user.uid}/${perfilRemetente.uid}`)).catch(() => {});

    desconectarOuvinteSessao();

    chatPrivadoAtivoId = chatId;
    outroUsuarioData = {
      uid: perfilRemetente.uid,
      nome: perfilRemetente.nome || "Usuário",
      avatar: sanitizarAvatarPv(perfilRemetente.avatar)
    };
    salvarSessaoPvLocal(chatId, outroUsuarioData);

    const sessaoRef = ref(rtdb, `conexoes_pv/${chatId}`);

    // Ativa a ligação e marca meu emPrivado = true no RTDB
    await update(sessaoRef, {
      status: "ativa"
    });
    await atualizarStatusEmPrivado(true);

    abrirJanelaPrivadoVisual(outroUsuarioData.avatar, outroUsuarioData.nome);

    ouvinteSessaoAtiva = onValue(sessaoRef, (snapshot) => {
      if (chatPrivadoAtivoId !== chatId) return;
      const dados = snapshot.val();

      if (!dados) {
        showToast("A conversa privada foi encerrada.");
        encerrarChatPrivado(false);
        return;
      }

      if (
        (dados.remetenteUid && dados.remetenteUid !== perfilRemetente.uid) ||
        (dados.destinatarioUid && dados.destinatarioUid !== user.uid)
      ) {
        return;
      }

      if (dados.mensagens) {
        sincronizarMensagensRecebidas(dados.mensagens);
      }
    });
  };

  // AÇÃO AO CLICAR EM RECUSAR
  btnRecusar.onclick = async () => {
    modal.classList.add("hidden");
    const user = auth.currentUser;

    if (user) {
      remove(ref(rtdb, `solicitacoes_pv/${user.uid}/${perfilRemetente.uid}`)).catch(() => {});
    }

    try {
      const sessaoRef = ref(rtdb, `conexoes_pv/${chatId}`);
      await update(sessaoRef, {
        status: "recusada"
      });
    } catch (e) {
      console.warn("Falha ao atualizar recusa da ligação:", e);
    }
  };
}

// =========================================================================
// ENCERRAMENTO E LIMPEZA TOTAL DA SESSÃO PRIVADA (SOMENTE NO X OU LOGOUT)
// =========================================================================
export function encerrarChatPrivado(destruirNoBanco = true) {
  const chatIdParaRemover = chatPrivadoAtivoId;

  desconectarOuvinteSessao();
  atualizarStatusEmPrivado(false);
  limparSessaoPvLocal();

  if (destruirNoBanco && chatIdParaRemover) {
    remove(ref(rtdb, `conexoes_pv/${chatIdParaRemover}`)).catch(() => {});
  }

  chatPrivadoAtivoId = null;
  outroUsuarioData = null;
  totalMensagensVistas = 0;
  mensagensNaoLidas = 0;
  mensagensNovasScrollPendentes = 0;
  atualizarBadgeNaoLidas();

  fecharJanelaPrivadoVisual();
}

function inicializarSeguro() {
  injetarDOMPrivado();
  if (auth.currentUser) {
    monitorarSolicitacoesRecebidas(auth.currentUser.uid);
    restaurarSessaoPrivadaSeExistir(auth.currentUser.uid);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", inicializarSeguro);
} else {
  inicializarSeguro();
}

document.addEventListener("chatdf:user-ready", (e) => {
  const user = e.detail?.user;
  if (user?.uid) {
    injetarDOMPrivado();
    monitorarSolicitacoesRecebidas(user.uid);
    restaurarSessaoPrivadaSeExistir(user.uid);
  }
});

// Ao clicar no botão Sair do site, encerra e apaga a conversa do banco
document.addEventListener("chatdf:user-logout", () => {
  encerrarChatPrivado(true);
  desconectarOuvinteConvites();
});

window.iniciarConversaPrivada = iniciarConversaPrivada;