import {
  doc,
  getDoc,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { auth, db } from "./firebase-config.js";

const DB_NAME = "ChatDF_LocalDatabase";
const DB_VERSION = 1;
const STORE_PROFILES = "user_profiles";
const CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 horas de validade

// Cache primária em memória RAM da aba (acesso síncrono em 0ms)
const memoryCache = new Map();

// Fila para evitar requisições repetidas ao mesmo UID no Firebase
const pendingRequests = new Map();

let idbPromise = null;

/**
 * Inicializa e mantém a conexão assíncrona única com o IndexedDB.
 */
function getIDB() {
  if (!idbPromise) {
    idbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const idb = event.target.result;
        if (!idb.objectStoreNames.contains(STORE_PROFILES)) {
          idb.createObjectStore(STORE_PROFILES, { keyPath: "uid" });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return idbPromise;
}

/**
 * Lê o registo de um perfil gravado no IndexedDB.
 */
async function getProfileFromIDB(uid) {
  try {
    const idb = await getIDB();
    return new Promise((resolve) => {
      const transaction = idb.transaction(STORE_PROFILES, "readonly");
      const store = transaction.objectStore(STORE_PROFILES);
      const req = store.get(uid);

      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (err) {
    console.warn("Falha na leitura do IndexedDB:", err);
    return null;
  }
}

/**
 * Grava ou atualiza a ficha do perfil no IndexedDB.
 */
async function saveProfileToIDB(profileData) {
  try {
    const idb = await getIDB();
    return new Promise((resolve) => {
      const transaction = idb.transaction(STORE_PROFILES, "readwrite");
      const store = transaction.objectStore(STORE_PROFILES);
      store.put(profileData);

      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => resolve(false);
    });
  } catch (err) {
    console.warn("Falha na gravação do IndexedDB:", err);
    return false;
  }
}

/**
 * Procura os dados oficiais na coleção /users do Firestore.
 */
async function fetchProfileFromFirestore(uid) {
  // Visitantes deslogados não consultam /users para evitar erro de permissão no Firestore
  if (!auth.currentUser) {
    return null;
  }




const isSubfolder =
    window.location.pathname.includes("/salas/") ||
    window.location.pathname.includes("/uso/");
  const defaultAvatar = isSubfolder ? "../img/avatar.png" : "./img/avatar.png";

  try {
    const docRef = doc(db, "users", uid);
    const snap = await getDoc(docRef);

    if (!snap.exists()) {
      return null;
    }

    const data = snap.data();
    const nomeRemoto = data.nome || data.name || data.displayName || "";
    const fotoBruta = data.foto || data.avatar || data.photoURL || "";
    const fotoRemota =
      !fotoBruta ||
      fotoBruta === "./img/avatar.png" ||
      fotoBruta === "img/avatar.png"
        ? defaultAvatar
        : fotoBruta;

    if (!nomeRemoto) {
      return null;
    }

    return {
      uid,
      user: nomeRemoto,
      photo: fotoRemota,
      cidade: data.cidade || data.city || "",
      vipNameColorType: data.vipNameColorType || "solid",
      vipNameColorSolid: data.vipNameColorSolid || "#1E293B",
      vipNameFont: data.vipNameFont || "default",
      vipAvatarFrame: data.vipAvatarFrame || "none",
      isVip: data.isVip === true,
      cachedAt: Date.now(),
    };
  } catch (err) {
    if (err.code !== "permission-denied") {
      console.error(`Erro ao obter perfil remoto do utilizador (${uid}):`, err);
    }
    return null;
  }
}

/**
 * Resolve o perfil do utilizador seguindo o fluxo de camadas:
 * 1. RAM da aba -> 2. IndexedDB -> 3. Firestore /users (com deduplicação)
 *
 * @param {string} uid Identificador único do utilizador
 * @param {object} fallbackData Dados provisórios caso existam na mensagem legada
 * @returns {Promise<object>} Ficha consolidada do utilizador
 */
export async function resolveUserProfile(uid, fallbackData = {}) {
  const isSubfolder =
    window.location.pathname.includes("/salas/") ||
    window.location.pathname.includes("/uso/");
  const defaultAvatar = isSubfolder ? "../img/avatar.png" : "./img/avatar.png";

  const normalizePhoto = (p) => {
    if (!p || p === "./img/avatar.png" || p === "img/avatar.png") {
      return defaultAvatar;
    }
    return p;
  };

  if (!uid) {
    return {
      user: fallbackData.user || "Usuário",
      photo: normalizePhoto(fallbackData.photo || fallbackData.avatar),
      cidade: fallbackData.cidade || "",
      vipNameColorType: fallbackData.vipNameColorType || "solid",
      vipNameColorSolid: fallbackData.vipNameColorSolid || "#1E293B",
      vipNameFont: fallbackData.vipNameFont || "default",
      vipAvatarFrame: fallbackData.vipAvatarFrame || "none",
    };
  }

  // 1. Verificação na Memória RAM (ignora registros inválidos com nome "Usuário")
  if (memoryCache.has(uid)) {
    const cachedRam = memoryCache.get(uid);
    if (cachedRam && cachedRam.user && cachedRam.user !== "Usuário") {
      return { ...cachedRam, photo: normalizePhoto(cachedRam.photo) };
    }
    memoryCache.delete(uid);
  }

  // 2. Verificação no IndexedDB (Disco Local)
  const cachedIDB = await getProfileFromIDB(uid);
  const now = Date.now();

  if (
    cachedIDB &&
    cachedIDB.user &&
    cachedIDB.user !== "Usuário" &&
    now - cachedIDB.cachedAt < CACHE_TTL_MS
  ) {
    const normalizedIDB = { ...cachedIDB, photo: normalizePhoto(cachedIDB.photo) };
    memoryCache.set(uid, normalizedIDB);
    return normalizedIDB;
  }

  // 3. Deduplicação de requisições ao Firestore
  if (pendingRequests.has(uid)) {
    return await pendingRequests.get(uid);
  }

  const fetchPromise = (async () => {
    const remoteProfile = await fetchProfileFromFirestore(uid);

    // Só grava no IndexedDB se o perfil veio confirmado e com nome válido do Firestore
    if (remoteProfile && remoteProfile.user && remoteProfile.user !== "Usuário") {
      memoryCache.set(uid, remoteProfile);
      saveProfileToIDB(remoteProfile);
      pendingRequests.delete(uid);
      return remoteProfile;
    }

    // Usa o dado que já veio na própria mensagem como fallback seguro
    const tempProfile = {
      uid,
      user: fallbackData.user || cachedIDB?.user || "Usuário",
      photo: normalizePhoto(
        fallbackData.photo || fallbackData.avatar || cachedIDB?.photo,
      ),
      cidade: fallbackData.cidade || cachedIDB?.cidade || "",
      vipNameColorType:
        fallbackData.vipNameColorType || cachedIDB?.vipNameColorType || "solid",
      vipNameColorSolid:
        fallbackData.vipNameColorSolid ||
        cachedIDB?.vipNameColorSolid ||
        "#1E293B",
      vipNameFont: fallbackData.vipNameFont || cachedIDB?.vipNameFont || "default",
      vipAvatarFrame:
        fallbackData.vipAvatarFrame || cachedIDB?.vipAvatarFrame || "none",
      cachedAt: now,
    };

    pendingRequests.delete(uid);
    return tempProfile;
  })();

  pendingRequests.set(uid, fetchPromise);
  return await fetchPromise;
}





/**
 * Atualiza o cache local imediatamente caso o próprio utilizador altere o perfil.
 */
export function invalidateLocalProfile(uid) {
  memoryCache.delete(uid);
}
