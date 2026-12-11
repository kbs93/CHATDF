import {
  getApps,
  initializeApp,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import {
  browserSessionPersistence,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import {
  getDatabase,
  onValue,
  ref,
  set,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-database.js";
import { app as mainApp } from "../js/firebase-config.js";

const adminFirebaseApp =
  getApps().find((a) => a.name === "adminPanel") ||
  initializeApp(mainApp.options, "adminPanel");

const auth = getAuth(adminFirebaseApp);
setPersistence(auth, browserSessionPersistence).catch(() => {});

const db = initializeFirestore(adminFirebaseApp, {
  experimentalForceLongPolling: true,
});
const rtdb = getDatabase(adminFirebaseApp);

// ========================================================================
// CREDENCIAIS DO ADMINISTRADOR
// ========================================================================
const ADMIN_UID = "kg6F0OF1cnbqnBpd1qWHGIIGHHO2";
const ADMIN_EMAIL = "kbswebb@gmail.com";

const SALAS_OFICIAIS = [
  { id: "geral", nome: "Bate papo Geral" },
  { id: "concurso", nome: "Concurso Público" },
  { id: "transito", nome: "Trânsito e Transporte" },
  { id: "lugares", nome: "Lugares para sair" },
  { id: "eventos", nome: "Eventos e Shows" },
  { id: "entretenimento", nome: "Entretenimento" },
  { id: "games", nome: "Games" },
  { id: "futebol", nome: "Futebol e Esportes" },
  { id: "religiao", nome: "Religião e Fé" },
  { id: "politica", nome: "Política" },
];

const TITULOS_ABAS = {
  tabVisao: {
    titulo: "Visão Geral",
    subtitulo: "Acompanhe o movimento das salas e ações recentes em tempo real",
  },
  tabDenuncias: {
    titulo: "Denúncias",
    subtitulo: "Analise denúncias enviadas pelos usuários e aplique bloqueios",
  },
  tabBloqueados: {
    titulo: "E-mails Bloqueados",
    subtitulo: "Gerencie a lista negra de contas impedidas de entrar no chat",
  },
  tabUsuarios: {
    titulo: "Usuários",
    subtitulo: "Consulte perfis cadastrados por e-mail, nome ou UID",
  },
  tabFeedbacks: {
    titulo: "Feedbacks & Contato",
    subtitulo: "Leia sugestões e mensagens enviadas pela comunidade",
  },
};

let todasDenuncias = [];
let todosBloqueados = [];
let painelIniciado = false;

function showAdmToast(msg) {
  const toast = document.getElementById("admToast");
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 3200);
}

function escaparHtml(texto) {
  const div = document.createElement("div");
  div.textContent = String(texto ?? "");
  return div.innerHTML;
}

function formatarData(valor) {
  if (!valor) return "-";
  const d = valor?.toDate ? valor.toDate() : new Date(valor);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function sanitizarIdEmail(email) {
  return String(email || "")
    .toLowerCase()
    .trim()
    .replace(/\./g, "_");
}

function usuarioEhAdmin(user) {
  if (!user) return false;
  const emailAtual = String(user.email || "").toLowerCase().trim();
  return user.uid === ADMIN_UID || emailAtual === ADMIN_EMAIL.toLowerCase();
}

function exibirErroLogin(mensagem) {
  const erroEl = document.getElementById("admLoginError");
  if (!erroEl) return;
  if (!mensagem) {
    erroEl.classList.add("hidden");
    erroEl.textContent = "";
    return;
  }
  erroEl.textContent = mensagem;
  erroEl.classList.remove("hidden");
}

// ========================================================================
// CONTROLE DE SESSÃO E FORMULÁRIO DE LOGIN (E-MAIL E SENHA)
// ========================================================================
onAuthStateChanged(auth, (user) => {
  const loginScreen = document.getElementById("admLoginScreen");
  const admApp = document.getElementById("admApp");

  if (!user) {
    admApp?.classList.add("hidden");
    loginScreen?.classList.remove("hidden");
    return;
  }

  if (!usuarioEhAdmin(user)) {
    admApp?.classList.add("hidden");
    loginScreen?.classList.remove("hidden");
    exibirErroLogin("Esta conta não possui permissão de administrador.");
    return;
  }

  exibirErroLogin("");
  loginScreen?.classList.add("hidden");
  admApp?.classList.remove("hidden");

  const emailEl = document.getElementById("admAdminEmail");
  if (emailEl) emailEl.textContent = user.email || user.uid;

  if (!painelIniciado) {
    painelIniciado = true;
    iniciarPainelAdmin();
  }
});

document.getElementById("btnToggleAdmPass")?.addEventListener("click", () => {
  const passInput = document.getElementById("admLoginPassword");
  const icon = document.querySelector("#btnToggleAdmPass i");
  if (!passInput) return;

  const isPass = passInput.type === "password";
  passInput.type = isPass ? "text" : "password";
  if (icon) {
    icon.className = isPass ? "bi bi-eye-slash" : "bi bi-eye";
  }
});

document.getElementById("formAdmLogin")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = (document.getElementById("admLoginEmail")?.value || "").trim();
  const senha = document.getElementById("admLoginPassword")?.value || "";
  const btnSubmit = document.getElementById("btnAdmSubmitLogin");

  exibirErroLogin("");

  if (email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
    exibirErroLogin("E-mail não autorizado para o painel administrativo.");
    return;
  }

  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.querySelector("span").textContent = "Autenticando...";
  }

  try {
    await signInWithEmailAndPassword(auth, email, senha);
  } catch (err) {
    console.error("Erro no login ADM:", err);
    if (err.code === "auth/invalid-credential" || err.code === "auth/wrong-password" || err.code === "auth/user-not-found") {
      exibirErroLogin("E-mail ou senha incorretos. Verifique se o provedor E-mail/Senha está ativo no Firebase.");
    } else if (err.code === "auth/too-many-requests") {
      exibirErroLogin("Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.");
    } else {
      exibirErroLogin("Não foi possível entrar. Código: " + (err.code || "erro"));
    }
  } finally {
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.querySelector("span").textContent = "Entrar no Painel";
    }
  }
});
document.getElementById("btnAdmLogout")?.addEventListener("click", async () => {
  painelIniciado = false;
  document.getElementById("formAdmLogin")?.reset();
  const emailInput = document.getElementById("admLoginEmail");
  const passInput = document.getElementById("admLoginPassword");
  if (emailInput) emailInput.value = "";
  if (passInput) {
    passInput.value = "";
    passInput.type = "password";
  }
  await signOut(auth);
});

// ========================================================================
// NAVEGAÇÃO LATERAL E MENU MOBILE
// ========================================================================
const sidebarEl = document.getElementById("admSidebar");
const backdropEl = document.getElementById("admSidebarBackdrop");

function fecharMenuMobile() {
  sidebarEl?.classList.remove("open");
  backdropEl?.classList.add("hidden");
}

document.getElementById("btnOpenSidebar")?.addEventListener("click", () => {
  sidebarEl?.classList.add("open");
  backdropEl?.classList.remove("hidden");
});

document.getElementById("btnCloseSidebar")?.addEventListener("click", fecharMenuMobile);
backdropEl?.addEventListener("click", fecharMenuMobile);

document.querySelectorAll(".adm-nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    const alvo = btn.dataset.tab;
    document.querySelectorAll(".adm-nav-item").forEach((t) => t.classList.remove("active"));
    document.querySelectorAll(".adm-section").forEach((s) => s.classList.remove("active"));

    btn.classList.add("active");
    document.getElementById(alvo)?.classList.add("active");

    const info = TITULOS_ABAS[alvo];
    if (info) {
      const titleEl = document.getElementById("admPageTitle");
      const subEl = document.getElementById("admPageSubtitle");
      if (titleEl) titleEl.textContent = info.titulo;
      if (subEl) subEl.textContent = info.subtitulo;
    }

    fecharMenuMobile();
  });
});

// ========================================================================
// INICIALIZAÇÃO DO PAINEL
// ========================================================================
function iniciarPainelAdmin() {
  monitorarOnlineTempoReal();
  carregarDenuncias();
  carregarBloqueados();
  carregarFeedbacks();
}

// ========================================================================
// 1. VISÃO GERAL - USUÁRIOS ONLINE EM TEMPO REAL (RTDB)
// ========================================================================
function monitorarOnlineTempoReal() {
  const statusRef = ref(rtdb, "status");
  onValue(statusRef, (snap) => {
    const dados = snap.val() || {};
    const agora = Date.now();
    const contagemPorSala = {};
    let totalOnline = 0;

    SALAS_OFICIAIS.forEach((s) => {
      contagemPorSala[s.id] = 0;
    });

    Object.values(dados).forEach((u) => {
      if (!u || (u.online !== true && u.online !== "true")) return;
      if (u.lastChanged && agora - u.lastChanged > 120000) return;

      totalOnline++;
      const sala = String(u.sala || "geral").toLowerCase();
      if (contagemPorSala[sala] !== undefined) {
        contagemPorSala[sala]++;
      }
    });

    const statOnline = document.getElementById("statOnlineTotal");
    if (statOnline) statOnline.textContent = String(totalOnline);

    const grid = document.getElementById("admRoomsGrid");
    if (grid) {
      grid.innerHTML = SALAS_OFICIAIS.map((s) => {
        const qtd = contagemPorSala[s.id] || 0;
        return `
          <div class="adm-room-card">
            <strong>${escaparHtml(s.nome)}</strong>
            <span>${qtd} ${qtd === 1 ? "online" : "online"}</span>
          </div>
        `;
      }).join("");
    }
  });
}

// ========================================================================
// 2. DENÚNCIAS (denuncias_usuarios)
// ========================================================================
async function carregarDenuncias() {
  const listaEl = document.getElementById("listaDenuncias");
  if (listaEl) listaEl.innerHTML = `<div class="adm-empty">Carregando denúncias...</div>`;

  try {
    const q = query(
      collection(db, "denuncias_usuarios"),
      orderBy("createdAt", "desc"),
      limit(100)
    );
    const snap = await getDocs(q);
    todasDenuncias = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const pendentes = todasDenuncias.filter((d) => d.status !== "resolvida").length;
    const badge = document.getElementById("badgeDenuncias");
    const stat = document.getElementById("statDenunciasTotal");
    if (badge) badge.textContent = String(pendentes);
    if (stat) stat.textContent = String(pendentes);

    renderizarDenuncias();
  } catch (err) {
    console.error("Erro ao carregar denúncias:", err);
    if (listaEl) {
      listaEl.innerHTML = `<div class="adm-empty">Não foi possível ler as denúncias no momento.</div>`;
    }
  }
}

function obterChaveAlvoDenuncia(item) {
  if (item.reportedUid) return `uid:${String(item.reportedUid).trim()}`;
  const email = String(item.reportedEmail || "").toLowerCase().trim();
  if (email && email !== "sem e-mail cadastrado") return `email:${email}`;
  return `nome:${String(item.reportedName || item.id).toLowerCase().trim()}`;
}

function renderizarDenuncias() {
  const listaEl = document.getElementById("listaDenuncias");
  const filtro = document.getElementById("filtroStatusDenuncia")?.value || "pendentes";
  if (!listaEl) return;

  // Conta o total de denúncias acumuladas por cada usuário (UID ou E-mail)
  const contagemPorUsuario = new Map();
  todasDenuncias.forEach((item) => {
    const chave = obterChaveAlvoDenuncia(item);
    contagemPorUsuario.set(chave, (contagemPorUsuario.get(chave) || 0) + 1);
  });

  const filtradas = todasDenuncias.filter((item) => {
    if (filtro === "pendentes") return item.status !== "resolvida";
    if (filtro === "resolvidas") return item.status === "resolvida";
    return true;
  });

  if (!filtradas.length) {
    listaEl.innerHTML = `<div class="adm-empty">Nenhuma denúncia encontrada neste filtro.</div>`;
    return;
  }

  listaEl.innerHTML = filtradas
    .map((d) => {
      const resolvida = d.status === "resolvida";
      const email = d.reportedEmail && d.reportedEmail !== "Sem e-mail cadastrado" ? d.reportedEmail : "";
      const chaveAlvo = obterChaveAlvoDenuncia(d);
      const totalDenunciasUsuario = contagemPorUsuario.get(chaveAlvo) || 1;

      const classeContador =
        totalDenunciasUsuario >= 3
          ? "tag-count-critical"
          : totalDenunciasUsuario === 2
            ? "tag-count-warn"
            : "tag-count-low";

      const textoContador =
        totalDenunciasUsuario >= 3
          ? `${totalDenunciasUsuario} denúncias • Reincidente`
          : totalDenunciasUsuario === 2
            ? `2 denúncias`
            : `1ª denúncia`;

      return `
        <div class="adm-item ${resolvida ? "is-resolved" : ""}">
          <div class="adm-item-info">
            <div class="adm-item-top">
              <span class="adm-item-title">${escaparHtml(d.reportedName || "Usuário")}</span>
              <span class="adm-tag ${classeContador}">
                <i class="bi bi-exclamation-octagon"></i> ${textoContador}
              </span>
              <span class="adm-tag ${resolvida ? "tag-ok" : "tag-danger"}">
                ${resolvida ? "Resolvida" : "Pendente"}
              </span>
            </div>
            <div class="adm-item-meta">
              <strong>E-mail:</strong> ${escaparHtml(email || "Não informado")} &bull;
              <strong>UID:</strong> ${escaparHtml(d.reportedUid || "-")}
            </div>
            <div class="adm-item-meta">
              <strong>Denunciado por:</strong> ${escaparHtml(d.reporterName || "Usuário")} em ${formatarData(d.createdAt)}
            </div>
            <div class="adm-item-reason">
              <strong>Motivo:</strong> ${escaparHtml(d.reason || "-")}
            </div>
          </div>

          <div class="adm-item-actions">
            ${
              email || d.reportedUid
                ? `<button type="button" class="adm-btn adm-btn-danger adm-btn-sm"
                    data-acao="banir-denuncia"
                    data-id="${escaparHtml(d.id)}"
                    data-uid="${escaparHtml(d.reportedUid || "")}"
                    data-email="${escaparHtml(email)}"
                    data-motivo="${escaparHtml(d.reason || "Violação das regras do Chat-DF")}">
                    <i class="bi bi-slash-circle"></i> Bloquear E-mail
                  </button>`
                : ""
            }
            ${
              !resolvida
                ? `<button type="button" class="adm-btn adm-btn-outline adm-btn-sm"
                    data-acao="arquivar-denuncia"
                    data-id="${escaparHtml(d.id)}">
                    <i class="bi bi-check2-circle"></i> Marcar Resolvida
                  </button>`
                : ""
            }
            <button type="button" class="adm-btn adm-btn-outline adm-btn-sm"
              data-acao="excluir-denuncia"
              data-id="${escaparHtml(d.id)}">
              <i class="bi bi-trash3"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}


document.getElementById("filtroStatusDenuncia")?.addEventListener("change", renderizarDenuncias);
document.getElementById("btnRecarregarDenuncias")?.addEventListener("click", carregarDenuncias);

document.getElementById("listaDenuncias")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-acao]");
  if (!btn) return;

  const acao = btn.dataset.acao;
  const id = btn.dataset.id;

  try {
    if (acao === "banir-denuncia") {
      await executarBloqueioCompleto({
        email: btn.dataset.email,
        uid: btn.dataset.uid,
        motivo: btn.dataset.motivo,
      });
      await updateDoc(doc(db, "denuncias_usuarios", id), {
        status: "resolvida",
        resolvidaEm: serverTimestamp(),
      });
      await carregarDenuncias();
      await carregarBloqueados();
    }

    if (acao === "arquivar-denuncia") {
      await updateDoc(doc(db, "denuncias_usuarios", id), {
        status: "resolvida",
        resolvidaEm: serverTimestamp(),
      });
      showAdmToast("Denúncia marcada como resolvida.");
      await carregarDenuncias();
    }

    if (acao === "excluir-denuncia") {
      await deleteDoc(doc(db, "denuncias_usuarios", id));
      showAdmToast("Registro de denúncia removido.");
      await carregarDenuncias();
    }
  } catch (err) {
    console.error("Erro na ação de denúncia:", err);
    showAdmToast("Sem permissão no Firestore para esta operação.");
  }
});

// ========================================================================
// 3. E-MAILS BLOQUEADOS (banned_emails + users/{uid})
// ========================================================================
async function executarBloqueioCompleto({ email = "", uid = "", motivo = "Violação das regras do Chat-DF" }) {
  const emailLimpo = String(email || "").toLowerCase().trim();
  const uidLimpo = String(uid || "").trim();

  if (!emailLimpo && !uidLimpo) {
    showAdmToast("Informe um e-mail ou UID válido.");
    return;
  }

  if (emailLimpo) {
    const docEmailId = sanitizarIdEmail(emailLimpo);
    await setDoc(doc(db, "banned_emails", docEmailId), {
      email: emailLimpo,
      uid: uidLimpo || null,
      reason: motivo,
      bannedAt: serverTimestamp(),
      bannedBy: auth.currentUser?.uid || ADMIN_UID,
    });
  }

  let uidAlvo = uidLimpo;
  if (!uidAlvo && emailLimpo) {
    const qUser = query(collection(db, "users"), where("email", "==", emailLimpo), limit(1));
    const snapUser = await getDocs(qUser);
    if (!snapUser.empty) {
      uidAlvo = snapUser.docs[0].id;
    }
  }

  if (uidAlvo) {
    await updateDoc(doc(db, "users", uidAlvo), {
      isBanned: true,
      status: "banned",
      banReason: motivo,
      bannedAt: Date.now(),
    }).catch(() => {});

    await set(ref(rtdb, `status/${uidAlvo}`), null).catch(() => {});
  }

  showAdmToast("Bloqueio aplicado com sucesso!");
}

async function carregarBloqueados() {
  const listaEl = document.getElementById("listaBloqueados");
  if (listaEl) listaEl.innerHTML = `<div class="adm-empty">Carregando e-mails bloqueados...</div>`;

  try {
    const snap = await getDocs(collection(db, "banned_emails"));
    todosBloqueados = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const badge = document.getElementById("badgeBloqueados");
    const stat = document.getElementById("statBloqueadosTotal");
    if (badge) badge.textContent = String(todosBloqueados.length);
    if (stat) stat.textContent = String(todosBloqueados.length);

    renderizarBloqueados();
  } catch (err) {
    console.error("Erro ao carregar bloqueados:", err);
    if (listaEl) {
      listaEl.innerHTML = `<div class="adm-empty">Não foi possível ler a lista de e-mails bloqueados.</div>`;
    }
  }
}

function renderizarBloqueados() {
  const listaEl = document.getElementById("listaBloqueados");
  const termo = (document.getElementById("buscaBloqueados")?.value || "").toLowerCase().trim();
  if (!listaEl) return;

  const filtrados = todosBloqueados.filter((b) => {
    const email = String(b.email || b.id || "").toLowerCase();
    const motivo = String(b.reason || "").toLowerCase();
    return email.includes(termo) || motivo.includes(termo);
  });

  if (!filtrados.length) {
    listaEl.innerHTML = `<div class="adm-empty">Nenhum e-mail bloqueado encontrado.</div>`;
    return;
  }

  listaEl.innerHTML = filtrados
    .map((b) => {
      const emailExibicao = b.email || b.id.replace(/_/g, ".");
      return `
        <div class="adm-item">
          <div class="adm-item-info">
            <div class="adm-item-top">
              <span class="adm-item-title">${escaparHtml(emailExibicao)}</span>
              <span class="adm-tag tag-danger">Bloqueado</span>
            </div>
            <div class="adm-item-meta">
              <strong>UID:</strong> ${escaparHtml(b.uid || "Não vinculado")} &bull;
              <strong>Data:</strong> ${formatarData(b.bannedAt)}
            </div>
            <div class="adm-item-reason">
              <strong>Motivo:</strong> ${escaparHtml(b.reason || "-")}
            </div>
          </div>

          <div class="adm-item-actions">
            <button
              type="button"
              class="adm-btn adm-btn-success adm-btn-sm"
              data-acao="desbloquear-email"
              data-id="${escaparHtml(b.id)}"
              data-uid="${escaparHtml(b.uid || "")}"
            >
              <i class="bi bi-unlock-fill"></i> Desbloquear
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

document.getElementById("formBloquearEmail")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const emailInput = document.getElementById("inputBloquearEmail");
  const uidInput = document.getElementById("inputBloquearUid");
  const motivoInput = document.getElementById("inputBloquearMotivo");

  try {
    await executarBloqueioCompleto({
      email: emailInput?.value,
      uid: uidInput?.value,
      motivo: motivoInput?.value,
    });

    if (emailInput) emailInput.value = "";
    if (uidInput) uidInput.value = "";
    if (motivoInput) motivoInput.value = "";

    await carregarBloqueados();
  } catch (err) {
    console.error("Erro ao bloquear:", err);
    showAdmToast("Sem permissão no Firestore para gravar em banned_emails.");
  }
});

document.getElementById("buscaBloqueados")?.addEventListener("input", renderizarBloqueados);

document.getElementById("listaBloqueados")?.addEventListener("click", async (e) => {
  const btn = e.target.closest('button[data-acao="desbloquear-email"]');
  if (!btn) return;

  const docId = btn.dataset.id;
  const uid = btn.dataset.uid;

  try {
    await deleteDoc(doc(db, "banned_emails", docId));

    if (uid) {
      await updateDoc(doc(db, "users", uid), {
        isBanned: false,
        status: "active",
        banReason: "",
      }).catch(() => {});
    }

    showAdmToast("E-mail desbloqueado com sucesso!");
    await carregarBloqueados();
  } catch (err) {
    console.error("Erro ao desbloquear:", err);
    showAdmToast("Erro ao desbloquear e-mail.");
  }
});

// ========================================================================
// 4. BUSCA E MODERAÇÃO DE USUÁRIOS (users)
// ========================================================================
// ========================================================================
// 4. BUSCA E MODERAÇÃO DE USUÁRIOS (users + VIP + Edição de Nome)
// ========================================================================
function formatarValidadeVipAdm(expiresAt) {
  if (!expiresAt || expiresAt <= Date.now()) return "Expirado";
  const dias = Math.ceil((expiresAt - Date.now()) / 86400000);
  return `Expira em ${dias} ${dias === 1 ? "dia" : "dias"} (${formatarData(expiresAt)})`;
}

document.getElementById("formBuscarUsuario")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const termoRaw = (document.getElementById("inputBuscaUsuario")?.value || "").trim();
  const listaEl = document.getElementById("listaUsuarios");
  if (!listaEl) return;

  if (!termoRaw) {
    showAdmToast("Digite um nome, e-mail ou UID para buscar.");
    return;
  }

  listaEl.innerHTML = `<div class="adm-empty">Buscando usuário...</div>`;

  try {
    const resultados = new Map();

    const docDireto = await getDoc(doc(db, "users", termoRaw));
    if (docDireto.exists()) {
      resultados.set(docDireto.id, { uid: docDireto.id, ...docDireto.data() });
    }

    if (termoRaw.includes("@")) {
      const qEmail = query(
        collection(db, "users"),
        where("email", "==", termoRaw.toLowerCase()),
        limit(10)
      );
      const snapEmail = await getDocs(qEmail);
      snapEmail.forEach((d) => resultados.set(d.id, { uid: d.id, ...d.data() }));
    }

    const qNome = query(
      collection(db, "users"),
      where("nome", ">=", termoRaw),
      where("nome", "<=", termoRaw + "\uf8ff"),
      limit(15)
    );
    const snapNome = await getDocs(qNome);
    snapNome.forEach((d) => resultados.set(d.id, { uid: d.id, ...d.data() }));

    if (!resultados.size) {
      listaEl.innerHTML = `<div class="adm-empty">Nenhum usuário encontrado para "${escaparHtml(termoRaw)}".</div>`;
      return;
    }

    listaEl.innerHTML = Array.from(resultados.values())
      .map((u) => {
        const banido = u.isBanned === true || u.status === "banned";
        const isVipAtivo = u.isVip === true && (!u.vipExpiresAt || u.vipExpiresAt > Date.now());
        const nomeAtual = u.nome || "Usuário";

        return `
          <div class="adm-item">
            <div class="adm-item-info">
              <div class="adm-item-top">
                <span class="adm-item-title">${escaparHtml(nomeAtual)}</span>
                ${
                  isVipAtivo
                    ? `<span class="adm-tag tag-vip"><i class="bi bi-gem"></i> VIP ATIVO</span>`
                    : `<span class="adm-tag tag-neutral">Conta Comum</span>`
                }
                <span class="adm-tag ${banido ? "tag-danger" : "tag-ok"}">
                  ${banido ? "Banido" : "Ativo"}
                </span>
              </div>
              <div class="adm-item-meta">
                <strong>E-mail:</strong> ${escaparHtml(u.email || "-")} &bull;
                <strong>Cidade:</strong> ${escaparHtml(u.cidade || "-")}
              </div>
              <div class="adm-item-meta">
                <strong>UID:</strong> ${escaparHtml(u.uid)}
                ${isVipAtivo && u.vipExpiresAt ? ` &bull; <strong>VIP:</strong> ${formatarValidadeVipAdm(u.vipExpiresAt)}` : ""}
              </div>
            </div>

            <div class="adm-item-actions">
              <button type="button" class="adm-btn adm-btn-outline adm-btn-sm"
                data-acao="editar-nome-usuario"
                data-uid="${escaparHtml(u.uid)}"
                data-nome="${escaparHtml(nomeAtual)}">
                <i class="bi bi-pencil-square"></i> Editar Nome
              </button>

              <button type="button" class="adm-btn adm-btn-outline adm-btn-sm"
                data-acao="limpar-nome-usuario"
                data-uid="${escaparHtml(u.uid)}"
                data-nome="${escaparHtml(nomeAtual)}">
                <i class="bi bi-eraser"></i> Limpar Nome
              </button>

              ${
                !isVipAtivo
                  ? `<button type="button" class="adm-btn adm-btn-vip adm-btn-sm"
                      data-acao="ativar-vip"
                      data-uid="${escaparHtml(u.uid)}"
                      data-nome="${escaparHtml(nomeAtual)}">
                      <i class="bi bi-gem"></i> Ativar VIP
                    </button>`
                  : `<button type="button" class="adm-btn adm-btn-outline adm-btn-sm"
                      data-acao="remover-vip"
                      data-uid="${escaparHtml(u.uid)}"
                      data-nome="${escaparHtml(nomeAtual)}">
                      <i class="bi bi-x-circle"></i> Remover VIP
                    </button>`
              }

              ${
                !banido
                  ? `<button type="button" class="adm-btn adm-btn-danger adm-btn-sm"
                      data-acao="banir-usuario"
                      data-uid="${escaparHtml(u.uid)}"
                      data-email="${escaparHtml(u.email || "")}">
                      <i class="bi bi-slash-circle"></i> Banir Usuário
                    </button>`
                  : `<button type="button" class="adm-btn adm-btn-success adm-btn-sm"
                      data-acao="desbanir-usuario"
                      data-uid="${escaparHtml(u.uid)}"
                      data-email="${escaparHtml(u.email || "")}">
                      <i class="bi bi-unlock-fill"></i> Reativar Conta
                    </button>`
              }
            </div>
          </div>
        `;
      })
      .join("");
  } catch (err) {
    console.error("Erro na busca de usuários:", err);
    listaEl.innerHTML = `<div class="adm-empty">Erro ao buscar usuário.</div>`;
  }
});

document.getElementById("listaUsuarios")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-acao]");
  if (!btn) return;

  const acao = btn.dataset.acao;
  const uid = btn.dataset.uid;
  const email = btn.dataset.email;
  const nomeAtual = btn.dataset.nome || "Usuário";

  const recarregarBuscaUsuarios = () => {
    document.getElementById("formBuscarUsuario")?.dispatchEvent(new Event("submit"));
  };

  if (acao === "editar-nome-usuario") {
    const novoNome = prompt(
      `Digite o novo nome de exibição para "${nomeAtual}" (máximo 10 caracteres):`,
      nomeAtual
    );
    if (novoNome === null) return;

    const nomeLimpo = novoNome.trim().slice(0, 10);
    if (!nomeLimpo) {
      showAdmToast("O nome não pode ficar vazio.");
      return;
    }

    try {
      await updateDoc(doc(db, "users", uid), {
        nome: nomeLimpo,
      });
      showAdmToast(`Nome atualizado para "${nomeLimpo}"!`);
      recarregarBuscaUsuarios();
    } catch (err) {
      console.error("Erro ao editar nome:", err);
      showAdmToast("Erro ao atualizar nome do usuário.");
    }
  }

  if (acao === "limpar-nome-usuario") {
    if (!confirm(`Resetar o nome impróprio "${nomeAtual}" para "Usuário"?`)) return;

    try {
      await updateDoc(doc(db, "users", uid), {
        nome: "Usuário",
      });
      showAdmToast("Nome impróprio removido e redefinido para Usuário.");
      recarregarBuscaUsuarios();
    } catch (err) {
      console.error("Erro ao limpar nome:", err);
      showAdmToast("Erro ao limpar nome do usuário.");
    }
  }

  if (acao === "ativar-vip") {
    const diasStr = prompt(
      `Quantos dias de VIP deseja ativar para "${nomeAtual}"?`,
      "30"
    );
    if (diasStr === null) return;

    const dias = parseInt(diasStr, 10);
    if (isNaN(dias) || dias <= 0) {
      showAdmToast("Informe uma quantidade válida de dias (ex: 3, 15 ou 30).");
      return;
    }

    const vipExpiresAt = Date.now() + dias * 86400000;

    try {
      await updateDoc(doc(db, "users", uid), {
        isVip: true,
        vipExpiresAt,
        vipActivatedByAdminAt: Date.now(),
      });
      showAdmToast(`VIP ativado por ${dias} ${dias === 1 ? "dia" : "dias"} para ${nomeAtual}!`);
      recarregarBuscaUsuarios();
    } catch (err) {
      console.error("Erro ao ativar VIP:", err);
      showAdmToast("Erro ao ativar status VIP.");
    }
  }

  if (acao === "remover-vip") {
    if (!confirm(`Remover o status VIP e os efeitos visuais de "${nomeAtual}"?`)) return;

    try {
      await updateDoc(doc(db, "users", uid), {
        isVip: false,
        vipExpiresAt: 0,
        vipNameColorType: "solid",
        vipNameColorSolid: "#1E293B",
        vipNameFont: "default",
        vipMsgColor: "#1E293B",
        vipAvatarFrame: "none",
        vipProfileBanner: "default",
        vipBannerUrl: "",
      });
      showAdmToast(`Status VIP removido de ${nomeAtual}.`);
      recarregarBuscaUsuarios();
    } catch (err) {
      console.error("Erro ao remover VIP:", err);
      showAdmToast("Erro ao remover status VIP.");
    }
  }

  if (acao === "banir-usuario") {
    if (!confirm(`Tem certeza que deseja banir "${email || uid}" do Chat-DF?`)) return;
    try {
      await executarBloqueioCompleto({
        email,
        uid,
        motivo: "Suspenso manualmente pelo administrador.",
      });
      await carregarBloqueados();
      recarregarBuscaUsuarios();
    } catch (err) {
      showAdmToast("Erro ao banir usuário.");
    }
  }

  if (acao === "desbanir-usuario") {
    try {
      if (uid) {
        await updateDoc(doc(db, "users", uid), {
          isBanned: false,
          status: "active",
          banReason: "",
        });
      }
      if (email) {
        await deleteDoc(doc(db, "banned_emails", sanitizarIdEmail(email))).catch(() => {});
      }
      showAdmToast("Conta reativada com sucesso!");
      await carregarBloqueados();
      recarregarBuscaUsuarios();
    } catch (err) {
      console.error("Erro ao reativar conta:", err);
      showAdmToast("Erro ao reativar conta.");
    }
  }
});



// ========================================================================
// 5. FEEDBACKS E CONTATO (feedbacks)
// ========================================================================
async function carregarFeedbacks() {
  const listaEl = document.getElementById("listaFeedbacks");
  if (listaEl) listaEl.innerHTML = `<div class="adm-empty">Carregando feedbacks...</div>`;

  try {
    const q = query(collection(db, "feedbacks"), orderBy("createdAt", "desc"), limit(80));
    const snap = await getDocs(q);
    const itens = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const badge = document.getElementById("badgeFeedbacks");
    const stat = document.getElementById("statFeedbacksTotal");
    if (badge) badge.textContent = String(itens.length);
    if (stat) stat.textContent = String(itens.length);

    if (!itens.length) {
      if (listaEl) listaEl.innerHTML = `<div class="adm-empty">Nenhum feedback recebido ainda.</div>`;
      return;
    }

    if (listaEl) {
      listaEl.innerHTML = itens
        .map((f) => {
          const autor = f.nome || f.name || "Anônimo";
          const texto = f.mensagem || f.text || "-";
          const origem = f.email ? `Contato (${f.email})` : "Feedback do Chat";

          return `
            <div class="adm-item">
              <div class="adm-item-info">
                <div class="adm-item-top">
                  <span class="adm-item-title">${escaparHtml(autor)}</span>
                  <span class="adm-tag tag-warn">${escaparHtml(origem)}</span>
                </div>
                <div class="adm-item-meta">
                  ${f.telefone ? `<strong>Tel:</strong> ${escaparHtml(f.telefone)} &bull; ` : ""}
                  <strong>Data:</strong> ${formatarData(f.createdAt)}
                </div>
                <div class="adm-item-reason">${escaparHtml(texto)}</div>
              </div>

              <div class="adm-item-actions">
                <button type="button" class="adm-btn adm-btn-outline adm-btn-sm" data-acao="excluir-feedback" data-id="${escaparHtml(f.id)}">
                  <i class="bi bi-trash3"></i> Excluir
                </button>
              </div>
            </div>
          `;
        })
        .join("");
    }
  } catch (err) {
    console.error("Erro ao carregar feedbacks:", err);
    if (listaEl) listaEl.innerHTML = `<div class="adm-empty">Não foi possível ler os feedbacks no momento.</div>`;
  }
}

document.getElementById("btnRecarregarFeedbacks")?.addEventListener("click", carregarFeedbacks);

document.getElementById("listaFeedbacks")?.addEventListener("click", async (e) => {
  const btn = e.target.closest('button[data-acao="excluir-feedback"]');
  if (!btn) return;

  try {
    await deleteDoc(doc(db, "feedbacks", btn.dataset.id));
    showAdmToast("Feedback excluído.");
    await carregarFeedbacks();
  } catch (err) {
    console.error("Erro ao excluir feedback:", err);
    showAdmToast("Erro ao excluir feedback.");
  }
});