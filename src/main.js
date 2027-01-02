import Hls from "hls.js";
import "./style.css";

const savedChannels = (() => {
  try {
    const value = JSON.parse(localStorage.getItem("vacaplay-channels") || "[]");
    return Array.isArray(value) ? value.filter(c => c && typeof c.name === "string" && typeof c.url === "string") : [];
  } catch { return []; }
})();
const savedFavorites = (() => {
  try {
    const value = JSON.parse(localStorage.getItem("vacaplay-favorites") || "[]");
    return Array.isArray(value) ? value : [];
  } catch { return []; }
})();
const state = { channels: savedChannels, favorites: new Set(savedFavorites), active: null, query: "", category: "Todos" };
const categories = ["Todos", "Favoritos", "España", "Noticias", "Deportes", "Cine", "Series", "Infantil", "Otros"];
const app = document.querySelector("#app");

const DB_NAME = "vacaplay-storage";
const DB_STORE = "playlists";
function openPlaylistDB() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("Almacenamiento avanzado no disponible."));
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DB_STORE)) request.result.createObjectStore(DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("No se pudo abrir el almacenamiento."));
  });
}
async function readSavedChannels() {
  const db = await openPlaylistDB();
  return new Promise((resolve, reject) => {
    const request = db.transaction(DB_STORE, "readonly").objectStore(DB_STORE).get("channels");
    request.onsuccess = () => { db.close(); resolve(request.result); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}
async function persistChannels(channels) {
  const db = await openPlaylistDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, "readwrite");
    tx.objectStore(DB_STORE).put(channels, "channels");
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error("No se pudieron guardar las listas.")); };
  });
}

function esc(value="") { return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function isSpanish(name, group="") {
  return /\b(españa|spain|spanish|español|andaluc[ií]a|canal sur|rtve|atresmedia|mediaset|la 1|la 2|antena 3|telecinco|cuatro|la sexta|mega|neox|nova|energy|fdf|boing|clan)\b/i.test(name+" "+group);
}
function categoryOf(name, group="") {
  const s=(name+" "+group).toLowerCase();
  if (/deport|sport|futbol|fútbol/.test(s)) return "Deportes";
  if (/noticia|news|24h|informativo/.test(s)) return "Noticias";
  if (/infantil|kids|clan|boing|disney/.test(s)) return "Infantil";
  if (/cine|pel[ií]cula|movie/.test(s)) return "Cine";
  if (/serie|series/.test(s)) return "Series";
  if (isSpanish(name,group)) return "España";
  return "Otros";
}
function parseM3U(text) {
  const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const out = [];
  let meta = "";

  // M3U Plus añade metadatos al EXTINF; los conservamos para mostrar
  // logos, grupos e información útil sin depender de un proveedor concreto.
  const readAttr = (line, key) => {
    const match = line.match(new RegExp("(?:^|\\s)" + key + '="([^"]*)"', "i"))
      || line.match(new RegExp("(?:^|\\s)" + key + "=([^\\s,]+)", "i"));
    return match?.[1] || "";
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (/^#EXTINF/i.test(line)) {
      meta = line;
      continue;
    }
    if (!line || line.startsWith("#") || !/^https?:\/\//i.test(line)) continue;

    const comma = meta.indexOf(",");
    const extinfName = comma >= 0 ? meta.slice(comma + 1).trim() : "";
    const tvgName = readAttr(meta, "tvg-name");
    const name = extinfName || tvgName || line;
    const group = readAttr(meta, "group-title");
    out.push({
      id: crypto.randomUUID(),
      name,
      url: line,
      logo: readAttr(meta, "tvg-logo"),
      group,
      category: categoryOf(name, group),
      tvgId: readAttr(meta, "tvg-id"),
      tvgName,
      tvgCountry: readAttr(meta, "tvg-country"),
      tvgLanguage: readAttr(meta, "tvg-language"),
      tvgUrl: readAttr(meta, "tvg-url"),
      radio: readAttr(meta, "radio"),
      catchup: readAttr(meta, "catchup"),
      catchupSource: readAttr(meta, "catchup-source"),
      timeshift: readAttr(meta, "timeshift")
    });
    meta = "";
  }
  return out;
}
function filtered() {
  return state.channels.filter(c => {
    const matchCat=state.category==="Todos" || (state.category==="Favoritos" ? state.favorites.has(c.id) : state.category==="España" ? isSpanish(c.name,c.group) : c.category===state.category);
    const matchQuery=(c.name+" "+c.group).toLowerCase().includes(state.query.toLowerCase());
    return matchCat && matchQuery;
  });
}
function render() {
  const list=filtered();
  app.innerHTML=`
    <header class="topbar"><a class="brand" href="#"><span class="brand-mark">V</span> Vaca<span>Play</span></a>
      <nav><a href="#inicio">Inicio</a><a href="#canales">Canales</a><a href="#favoritos" id="fav-nav">Favoritos</a></nav>
      <label class="search"><span>⌕</span><input id="search" placeholder="Buscar canales..." value="${esc(state.query)}"></label>
      <button class="import-btn" id="import-open">＋ Añadir lista</button><input id="file" type="file" accept=".m3u,.m3u8,.txt" hidden>
    </header>
    <main id="inicio">
      <section class="hero"><div class="hero-copy"><p class="eyebrow">TU TELEVISIÓN, A TU MANERA</p><h1>Todo lo que<br>quieres ver<span>.</span></h1><p class="hero-desc">Tus canales y listas M3U, organizados en un solo lugar.</p><div class="hero-actions"><button class="primary" id="hero-import">＋ Importar lista M3U</button><span class="secure">● Tus listas se procesan en este dispositivo</span></div></div><div class="hero-art"><div class="orb"></div><div class="screen"><div class="screen-lines"></div><b>V</b><small>VACAPLAY</small></div></div></section>
      <section class="library" id="canales"><div class="section-head"><div><p class="eyebrow">TU BIBLIOTECA</p><h2>Explora canales</h2></div><span class="count">${state.channels.length} canales importados</span></div>
        <div class="chips">${categories.map(c=>`<button class="chip ${state.category===c?"selected":""}" data-cat="${c}">${c}</button>`).join("")}</div>
        ${state.channels.length===0 ? `<div class="empty"><div class="empty-icon">▤</div><h3>Tu pantalla está lista</h3><p>Importa cualquier lista M3U compatible que tengas derecho a reproducir.</p><button class="primary" id="empty-import">Importar primera lista</button><small>VacaPlay no proporciona canales ni listas.</small></div>` :
        list.length===0 ? `<div class="empty compact">No hay canales en esta categoría o búsqueda.</div>` :
        `<div class="channel-grid">${list.map(c=>`<article class="channel" data-play="${c.id}"><div class="channel-logo">${c.logo?`<img src="${esc(c.logo)}" alt="" loading="lazy" onerror="this.remove()">`:`<span>${esc(c.name.slice(0,1).toUpperCase())}</span>`}<button class="heart ${state.favorites.has(c.id)?"on":""}" data-fav="${c.id}" aria-label="Favorito">♥</button></div><div class="channel-info"><b>${esc(c.name)}</b><small>${esc(c.group || c.category)}</small></div></article>`).join("")}</div>`}
      </section>
      <footer>VacaPlay <span>·</span> Reproduce únicamente contenido al que tengas acceso autorizado.</footer>
    </main>
    <div class="modal ${state.showImport?"open":""}" id="import-modal"><div class="dialog"><button class="close" id="close-modal">×</button><p class="eyebrow">AÑADIR CONTENIDO</p><h2>Importar lista M3U</h2><p>Selecciona un archivo local. La lista se procesa en tu navegador.</p><button class="upload-zone" id="choose-file">↥ <b>Elegir archivo M3U</b><small>También puedes usar .m3u8 o .txt</small></button><div class="or">O pega la URL de tu lista M3U</div><input class="url-input" id="playlist-url" placeholder="https://.../lista.m3u"><button class="primary full" id="load-url">Cargar lista</button><p class="notice" id="import-status"></p></div></div>
    <div class="player ${state.active?"open":""}" id="player"><div class="player-top"><b id="playing-title">Reproduciendo</b><button id="close-player">✕ Cerrar</button></div><video id="video" controls autoplay playsinline></video><p id="player-note">La reproducción depende del formato y de los permisos/CORS del proveedor.</p></div>`;
  bind();
}
async function importText(text) {
  const parsed=parseM3U(text);
  if (!parsed.length) { status("No se encontraron enlaces HTTP válidos en el archivo."); return; }
  const combined=[...state.channels,...parsed];
  try {
    await persistChannels(combined);
    state.channels=combined;
    try { localStorage.setItem("vacaplay-channels", JSON.stringify(combined)); } catch {}
    state.category="Todos"; state.query=""; state.showImport=false; render();
  } catch {
    status("La lista se ha cargado, pero no se ha podido guardar en este dispositivo. Comprueba el espacio disponible del navegador.");
  }
}
function status(msg) { const el=document.querySelector("#import-status"); if(el) el.textContent=msg; }
function bind() {
  const open=()=>{state.showImport=true;render();};
  ["import-open","hero-import","empty-import"].forEach(id=>document.getElementById(id)?.addEventListener("click",open));
  document.getElementById("close-modal")?.addEventListener("click",()=>{state.showImport=false;render();});
  document.getElementById("choose-file")?.addEventListener("click",()=>document.getElementById("file").click());
  document.getElementById("file")?.addEventListener("change",async e=>{const f=e.target.files?.[0];if(f) importText(await f.text());});
  document.getElementById("load-url")?.addEventListener("click",async()=>{const url=document.getElementById("playlist-url").value.trim();if(!url) return status("Introduce una URL.");const button=document.getElementById("load-url");button.disabled=true;status("Cargando lista…");try{const res=await fetch("/api/playlist",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url})});const body=await res.text();if(!res.ok){let message="No se pudo descargar la lista.";try{message=JSON.parse(body).error||message;}catch{}throw new Error(message);}if(!body.trimStart().startsWith("#EXTM3U")) throw new Error("La respuesta no contiene una lista M3U válida.");importText(body);}catch(err){status(err.message||"No se pudo cargar la lista. Comprueba la dirección y los permisos del proveedor.");}finally{button.disabled=false;}});
  document.getElementById("search")?.addEventListener("input",e=>{state.query=e.target.value;const pos=e.target.selectionStart;render();const el=document.getElementById("search");el.focus();el.setSelectionRange(pos,pos);});
  document.querySelectorAll("[data-cat]").forEach(b=>b.addEventListener("click",()=>{state.category=b.dataset.cat;render();}));
  document.querySelectorAll("[data-fav]").forEach(b=>b.addEventListener("click",e=>{e.stopPropagation();const id=b.dataset.fav;state.favorites.has(id)?state.favorites.delete(id):state.favorites.add(id);localStorage.setItem("vacaplay-favorites",JSON.stringify([...state.favorites]));render();}));
  document.querySelectorAll("[data-play]").forEach(el=>el.addEventListener("click",()=>play(state.channels.find(c=>c.id===el.dataset.play))));
  document.getElementById("close-player")?.addEventListener("click",stop);
  document.getElementById("fav-nav")?.addEventListener("click",e=>{e.preventDefault();state.category="Favoritos";render();document.getElementById("canales")?.scrollIntoView({behavior:"smooth"});});
}
function play(channel) {
  if(!channel) return; state.active=channel; const modal=document.getElementById("player"); modal.classList.add("open"); document.getElementById("playing-title").textContent=channel.name;
  const video=document.getElementById("video"); const url=channel.url;
  if(Hls.isSupported() && /\.m3u8($|\?)/i.test(url)){const hls=new Hls();hls.loadSource(url);hls.attachMedia(video);video._hls=hls;}
  else {video.src=url;video.play().catch(()=>{});}
}
function stop(){const video=document.getElementById("video");if(video?._hls){video._hls.destroy();delete video._hls;}if(video){video.pause();video.removeAttribute("src");video.load();}state.active=null;document.getElementById("player")?.classList.remove("open");}
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}));
async function startApp() {
  // Mostrar la interfaz inmediatamente: el inicio no debe depender de IndexedDB.
  render();
  try {
    const stored = await readSavedChannels();
    if (Array.isArray(stored)) {
      state.channels = stored;
      try { localStorage.setItem("vacaplay-channels", JSON.stringify(stored)); } catch {}
      render();
    } else if (state.channels.length) {
      await persistChannels(state.channels);
    }
  } catch {
    // Si IndexedDB falla, la interfaz sigue disponible con el respaldo local.
  }
}
startApp();