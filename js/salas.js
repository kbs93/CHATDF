import { auth } from "./firebase-config.js";
import {
  debounceUpdateRoomPresence,
  listenRoomsUserCounts,
} from "./presence.js";
import { showToast } from "./ui.js";

export const salas = [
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
window.salas = salas;

const MAX_USERS_PER_ROOM = 5;
export const roomCounts = {};

// Identifica a sala ativa pelo atributo data-sala do <body> ou pelo nome do arquivo HTML
const salaDoBody = document.body.dataset.sala;
const nomeArquivo = window.location.pathname.split("/").pop()?.replace(".html", "");
const urlParams = new URLSearchParams(window.location.search);
const salaAtual = (
  salaDoBody ||
  urlParams.get("sala") ||
  (salas.some((s) => s.id === nomeArquivo) ? nomeArquivo : "geral")
).toLowerCase();

// Conecta eventos nos cards HTML estáticos (sem duplicar elementos)
document.querySelectorAll("#salas-lista .live-room-item").forEach((link) => {
  const salaId = link.dataset.salaId;
  if (!salaId) return;

  // Marca a sala atual como ativa
  link.classList.toggle("active", salaId.toLowerCase() === salaAtual);

  link.addEventListener("click", (e) => {
    e.preventDefault();

    const totalNaSala = roomCounts[salaId] || 0;
    if (totalNaSala >= MAX_USERS_PER_ROOM) {
      const salaObj = salas.find((s) => s.id === salaId);
      showToast(
        `A sala ${salaObj ? salaObj.nome : salaId} está Cheia no momento. Tente novamente em alguns minutos!`
      );
      return;
    }

    // Troca instantânea sem recarregar a página
    if (window.trocarSalaSemPiscar) {
      window.trocarSalaSemPiscar(salaId);
    }

    // Atualiza presença no Realtime Database com debounce
    const user = auth?.currentUser;
    if (user && user.uid) {
      debounceUpdateRoomPresence(user.uid, salaId);
    }
  });
});

// Ouvinte de Presença em tempo real
listenRoomsUserCounts(salas, (counts) => {
  salas.forEach((sala) => {
    const total = counts[sala.id] || 0;
    roomCounts[sala.id] = total;

    const el = document.getElementById(`online-${sala.id}`);
    if (!el) return;

    if (total >= MAX_USERS_PER_ROOM) {
      el.innerHTML = `<span style="color: #07884c;">Sala Cheia ( ${MAX_USERS_PER_ROOM}/${MAX_USERS_PER_ROOM} )</span>`;
    } else {
      el.textContent = total === 1 ? "1 online" : `${total} online`;
    }
  });
});