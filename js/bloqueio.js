// bloqueio.js - Módulo de Moderação, Denúncias e Bloqueio do Chat-DF

import {
  ref,
  set,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-database.js";
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { auth, db, rtdb, signOutUser } from "./firebase-config.js";
import { showToast } from "./ui.js";

/**
 * Verifica se o usuário autenticado está na lista de banidos/bloqueados.
 * Retorna true se estiver bloqueado (e executa a rotina de expulsão).
 */
export async function verificarUsuarioBloqueado(user, userData = null) {
  if (!user) return false;

  try {
    // 1. Checagem direta nos dados do documento do usuário
    if (
      userData &&
      (userData.isBanned === true || userData.status === "banned")
    ) {
      await executarExpulsaoBloqueio(
        user,
        userData.banReason || "Violação dos termos de uso da comunidade.",
      );
      return true;
    }

    // 2. Checagem por documento se userData não foi passado
    if (!userData) {
      const userDocRef = doc(db, "users", user.uid);
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        const data = snap.data();
        if (data.isBanned === true || data.status === "banned") {
          await executarExpulsaoBloqueio(
            user,
            data.banReason || "Violação dos termos de uso da comunidade.",
          );
          return true;
        }
      }
    }

    // 3. Checagem secundária por e-mail na coleção banned_emails (caso tenha sido banido por e-mail direto)
    if (user.email) {
      const sanitizedEmail = user.email
        .toLowerCase()
        .trim()
        .replace(/\./g, "_");
      const bannedEmailRef = doc(db, "banned_emails", sanitizedEmail);
      const bannedSnap = await getDoc(bannedEmailRef);

      if (bannedSnap.exists()) {
        const banInfo = bannedSnap.data();
        await executarExpulsaoBloqueio(
          user,
          banInfo.reason || "E-mail suspenso por moderação.",
        );
        return true;
      }
    }

    return false;
  } catch (err) {
    console.error("Erro na checagem de bloqueio:", err);
    return false;
  }
}

/**
 * Executa o encerramento de sessão do usuário banido e exibe o modal informativo (UX).
 */
async function executarExpulsaoBloqueio(user, motivo) {
  try {
    // Remove presença online imediata
    if (user?.uid) {
      const userStatusRef = ref(rtdb, "status/" + user.uid);
      await set(userStatusRef, null);
    }

    // Limpa caches locais
    localStorage.removeItem("chatdf_user_area_cache");
    localStorage.removeItem("chatdf_user_color");

    // Desloga no Firebase Auth
    await signOutUser();

    // Renderiza modal de aviso de suspensão
    exibirModalContaSuspensa(motivo);
  } catch (err) {
    console.error("Erro ao processar expulsão:", err);
  }
}

/**
 * Modal visual informando a suspensão da conta ao usuário.
 */
function exibirModalContaSuspensa(motivo) {
  let modal = document.getElementById("bannedNoticeModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "bannedNoticeModal";
    modal.style.cssText = `
      position: fixed; inset: 0; background: rgba(0,0,0,0.75);
      display: flex; align-items: center; justify-content: center;
      z-index: 100000; padding: 16px;
    `;
    modal.innerHTML = `
      <div style="background: #fff; width: 100%; max-width: 420px; border-radius: 20px; padding: 26px; text-align: center; box-shadow: 0 15px 35px rgba(0,0,0,0.3);">
        <div style="width: 58px; height: 58px;  color: #615e5e4d; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 95px; margin-bottom: 14px;">
         <i class="bi bi-emoji-frown"></i>
        </div>
        <h4 style="font-size: 20px; font-weight: 700; color: #1e1b4b; margin-bottom: 8px;">Acesso Suspenso</h4>
        <p style="font-size: 14px; color: #555; line-height: 1.6; margin-bottom: 20px;">
          Esta conta foi permanentemente suspensa do <strong>Chat-DF</strong> por violação grave dos Termos de Uso e das Diretrizes da Comunidade. O acesso às salas e recursos da plataforma está bloqueado.
        </p>
        <button id="closeBannedNoticeBtn" type="button" style="width: 100%; padding: 12px; background: #020641; color: #fff; border: none; border-radius: 12px; font-weight: 600; font-size: 14px; cursor: pointer;">
          Entendido
        </button>
      </div>
    `;
    document.body.appendChild(modal);

    document.getElementById("closeBannedNoticeBtn")?.addEventListener("click", () => {
      modal.remove();
      window.location.href = "../index.html";
    });
  }
}

/**
 * Inicializa a escuta dos modais de denúncia existentes no chat.html e index.html.
 */
/**
 * Inicializa a escuta dos modais de denúncia existentes no chat.html e index.html.
 * Centralizado e compatível com as regras de 'denuncias_usuarios'.
 */

/**
 * Verifica se o usuário autenticado já denunciou o alvo anteriormente
 */
export async function usuarioJaFoiDenunciado(targetUid) {
  if (!auth.currentUser || !targetUid) return false;

  // 1. Checagem rápida em cache local
  try {
    const localList = JSON.parse(
      localStorage.getItem(`denunciados_${auth.currentUser.uid}`) || "[]",
    );
    if (localList.includes(targetUid)) return true;
  } catch (e) {}

  // 2. Checagem direta na conta do usuário no Firestore
  try {
    const userSnap = await getDoc(doc(db, "users", auth.currentUser.uid));
    if (userSnap.exists()) {
      const lista = userSnap.data().denunciadosList || [];
      if (lista.includes(targetUid)) {
        // Atualiza cache local
        try {
          localStorage.setItem(
            `denunciados_${auth.currentUser.uid}`,
            JSON.stringify(lista),
          );
        } catch (e) {}
        return true;
      }
    }
  } catch (err) {
    console.warn("Erro ao verificar histórico de denúncia:", err);
  }
return false;
}

/**
 * Verifica se o alvo está bloqueado individualmente pelo usuário logado (bloqueadosList)
 */
export async function usuarioEstaBloqueadoPorMim(targetUid) {
  if (!auth.currentUser || !targetUid) return false;

  const meuUid = auth.currentUser.uid;

  // 1. Consulta o Firestore como fonte oficial e sincroniza o cache local
  try {
    const userSnap = await getDoc(doc(db, "users", meuUid));
    if (userSnap.exists()) {
      const lista = Array.isArray(userSnap.data().bloqueadosList)
        ? userSnap.data().bloqueadosList
        : [];
      try {
        localStorage.setItem(`bloqueados_${meuUid}`, JSON.stringify(lista));
      } catch (e) {}
      return lista.includes(targetUid);
    }
  } catch (err) {
    console.warn("Erro ao verificar lista de bloqueados no Firestore:", err);
  }

  // 2. Fallback para cache local apenas se falhar a leitura no Firestore
  try {
    const localList = JSON.parse(
      localStorage.getItem(`bloqueados_${meuUid}`) || "[]",
    );
    return localList.includes(targetUid);
  } catch (e) {}

  return false;
}
/**
 * Bloqueia um usuário exclusivamente para o usuário logado (salva em users/{meuUid}.bloqueadosList)
 */
export async function bloquearUsuarioParaMim(targetUid) {
  if (!auth.currentUser || !targetUid) return false;
  if (auth.currentUser.uid === targetUid) return false;

  try {
    const meuUid = auth.currentUser.uid;
    const meuPerfilRef = doc(db, "users", meuUid);

    await setDoc(
      meuPerfilRef,
      {
        bloqueadosList: arrayUnion(targetUid),
      },
      { merge: true },
    );

    try {
      const localList = JSON.parse(
        localStorage.getItem(`bloqueados_${meuUid}`) || "[]",
      );
      if (!localList.includes(targetUid)) {
        localList.push(targetUid);
        localStorage.setItem(`bloqueados_${meuUid}`, JSON.stringify(localList));
      }
    } catch (e) {}

    return true;
  } catch (err) {
    console.error("Erro ao bloquear usuário:", err);
    return false;
  }
}

export function initDenuncias() {
 
  const modalDenuncia =
    document.getElementById("reportUserModal") ||
    document.getElementById("reportModal");
  const btnSubmit = document.getElementById("submitReportBtn");
  const btnCancel = document.getElementById("cancelReportBtn");
  const btnCloseX = document.getElementById("closeReportModalX");
  const reasonInput = document.getElementById("reportReasonSelect");
  const reportBtn = document.getElementById("reportUserBtn");

const fecharModal = () => {
    if (modalDenuncia) {
      delete modalDenuncia.dataset.origemDenuncia;
      modalDenuncia.style.display = "none";
      modalDenuncia.classList.add("hidden");
    }
  };

  // Trava de abertura pelo botão de bandeira do modal de perfil
  reportBtn?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (!auth.currentUser) {
      showToast("Você precisa estar logado para denunciar.");
      return;
    }

    const targetUid =
      reportBtn.getAttribute("data-target-uid") ||
      window.appState?.currentViewedProfileId;

    if (!targetUid) {
      showToast("Não foi possível identificar o usuário denunciado.");
      return;
    }

    if (auth.currentUser.uid === targetUid) {
      showToast("Você não pode denunciar o seu próprio perfil.");
      return;
    }

    const jaDenunciou = await usuarioJaFoiDenunciado(targetUid);
    if (jaDenunciou) {
      showToast("Você já enviou uma denúncia contra este usuário.");
      return;
    }

    if (modalDenuncia) {
      modalDenuncia.classList.remove("hidden");
      modalDenuncia.style.display = "flex";
    }
  });

  btnCancel?.addEventListener("click", fecharModal);
  btnCloseX?.addEventListener("click", fecharModal);

  btnSubmit?.addEventListener("click", async () => {
    const targetUid =
      reportBtn?.getAttribute("data-target-uid") ||
      window.appState?.currentViewedProfileId;
    const motivo = reasonInput?.value?.trim();

    if (!auth.currentUser) {
      showToast("Você precisa estar logado para denunciar.");
      return;
    }

    if (!targetUid) {
      showToast("Não foi possível identificar o usuário denunciado.");
      return;
    }

    if (auth.currentUser.uid === targetUid) {
      showToast("Você não pode denunciar a si mesmo.");
      return;
    }

    if (!motivo) {
      showToast("Selecione o motivo da denúncia.");
      return;
    }

    const jaDenunciou = await usuarioJaFoiDenunciado(targetUid);
    if (jaDenunciou) {
      showToast("Você já denúnciou este usuário.");
      fecharModal();
      return;
    }

    try {
      // 1. Busca os dados do autor da denúncia
      const reporterProfileRef = doc(db, "users", auth.currentUser.uid);
      const reporterSnap = await getDoc(reporterProfileRef);
      const reporterData = reporterSnap.exists() ? reporterSnap.data() : {};
      const reporterName =
        reporterData.nome || auth.currentUser.displayName || "Usuário";

      // 2. Busca os dados do denunciado (nome e e-mail)
      const targetProfileRef = doc(db, "users", targetUid);
      const targetSnap = await getDoc(targetProfileRef);
      const targetData = targetSnap.exists() ? targetSnap.data() : {};
      const targetName =
        targetData.nome || window.__currentProfileData?.nome || "Usuário";
      const targetEmail = targetData.email || "Sem e-mail cadastrado";

      // 3. Monta o ID idêntico ao padrão
      // 3. Monta o ID usando o nome do DENUNCIADO (facilita moderação e contagem visual)
      const agora = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const dataId = `${agora.getFullYear()}-${pad(agora.getMonth() + 1)}-${pad(agora.getDate())}_${pad(agora.getHours())}-${pad(agora.getMinutes())}-${pad(agora.getSeconds())}`;
      const nomeLimpoDenunciado = targetName
        .trim()
        .replace(/\s+/g, "_")
        .replace(/[^\wÀ-ÿ_-]/g, "");
      const docId = `denunciado_${nomeLimpoDenunciado}_${dataId}`;



const origemDenuncia = modalDenuncia?.dataset?.origemDenuncia || "perfil_publico";

      // 4. Salva a denúncia na coleção incluindo o e-mail do infrator e a origem
      await setDoc(doc(db, "denuncias_usuarios", docId), {
        reportedUid: targetUid,
        reportedName: targetName,
        reportedEmail: targetEmail,
        reporterUid: auth.currentUser.uid,
        reporterName: reporterName,
        reason: motivo,
        origem: origemDenuncia,
        createdAt: serverTimestamp(),
      });

      // 5. Grava no perfil do denunciante para NUNCA mais abrir para esta pessoa
      const listaAtual = Array.isArray(reporterData.denunciadosList)
        ? reporterData.denunciadosList
        : [];
      if (!listaAtual.includes(targetUid)) {
        listaAtual.push(targetUid);
      }

      await setDoc(
        reporterProfileRef,
        {
          denunciadosList: listaAtual,
          ultimoUsuarioDenunciado: targetUid,
        },
        { merge: true },
      );

      // Atualiza o cache local
      try {
        localStorage.setItem(
          `denunciados_${auth.currentUser.uid}`,
          JSON.stringify(listaAtual),
        );
      } catch (e) {}

      if (origemDenuncia === "chat_privado") {
        const { encerrarChatPrivado } = await import("./privado.js");
        encerrarChatPrivado(true);
        showToast("Denúncia enviada e conversa encerrada.");
      } else {
        showToast("Denúncia enviada com sucesso.");
      }

      fecharModal();


  
      if (reportBtn) reportBtn.style.opacity = "0.5";
      const contextReportBtn = document.getElementById("contextReportBtn");
      if (contextReportBtn) contextReportBtn.style.opacity = "0.5";
    } catch (err) {
      console.error("Erro ao registrar denúncia:", err);
      showToast("Erro ao enviar denúncia. Tente novamente.");
    }
  });
}
