const ALLOWED_HOSTS = new Set(["vn120.zpqsdpo.top"]);
const MAX_BYTES = 5 * 1024 * 1024;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método no permitido." });
  }

  try {
    const { url: rawUrl } = req.body || {};
    if (typeof rawUrl !== "string" || rawUrl.length > 4096) {
      return res.status(400).json({ error: "Dirección no válida." });
    }

    const url = new URL(rawUrl);
    if (!["http:", "https:"].includes(url.protocol) ||
        !ALLOWED_HOSTS.has(url.hostname.toLowerCase()) ||
        url.username || url.password ||
        (url.port && !["80", "443", "8080"].includes(url.port))) {
      return res.status(400).json({ error: "Este servidor solo admite direcciones del proveedor autorizado configurado." });
    }

    // Normaliza barras repetidas en la ruta sin alterar los parámetros de acceso.
    url.pathname = url.pathname.replace(/\\{2,}/g, "/");
    const upstream = await fetch(url.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
      headers: { "Accept": "application/x-mpegURL, audio/x-mpegurl, text/plain, */*" }
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      return res.status(502).json({ error: "El proveedor redirige la petición y no se ha seguido por seguridad." });
    }
    if (!upstream.ok) {
      return res.status(502).json({ error: "El proveedor respondió con HTTP " + upstream.status + "." });
    }

    const declared = Number(upstream.headers.get("content-length") || 0);
    if (declared > MAX_BYTES) {
      return res.status(413).json({ error: "La lista supera el tamaño máximo permitido (5 MB)." });
    }

    const reader = upstream.body?.getReader();
    if (!reader) return res.status(502).json({ error: "El proveedor no devolvió contenido." });
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        return res.status(413).json({ error: "La lista supera el tamaño máximo permitido (5 MB)." });
      }
      chunks.push(value);
    }

    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const text = new TextDecoder("utf-8").decode(bytes);
    if (!text.trimStart().startsWith("#EXTM3U")) {
      return res.status(422).json({ error: "La dirección no ha devuelto una lista M3U válida." });
    }
    return res.status(200).json({ content: text });
  } catch (error) {
    const message = error?.name === "TimeoutError"
      ? "El proveedor ha tardado demasiado en responder."
      : "No se pudo conectar con el proveedor. Comprueba la dirección y que el servicio esté disponible.";
    return res.status(502).json({ error: message });
  }
}
