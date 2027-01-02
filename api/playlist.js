import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_BYTES = 30 * 1024 * 1024;

function isPrivateIPv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19));
}

function isPrivateIPv6(address) {
  const value = address.toLowerCase().split("%")[0];
  return value === "::" || value === "::1" ||
    value.startsWith("fc") || value.startsWith("fd") ||
    /^fe[89ab]/.test(value) || value.startsWith("::ffff:");
}

function isPublicAddress(address) {
  const version = isIP(address);
  if (version === 4) return !isPrivateIPv4(address);
  if (version === 6) return !isPrivateIPv6(address);
  return false;
}

async function validatePublicHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal")) return false;

  if (isIP(host)) return isPublicAddress(host);

  try {
    const addresses = await lookup(host, { all: true, verbatim: true });
    return addresses.length > 0 && addresses.every(item => isPublicAddress(item.address));
  } catch {
    return false;
  }
}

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
        url.username || url.password ||
        (url.port && !["80", "443", "8080", "8443"].includes(url.port))) {
      return res.status(400).json({ error: "Introduce una URL HTTP o HTTPS válida." });
    }

    // Se admiten proveedores distintos, pero se bloquean destinos locales o privados
    // para evitar que el proxy pueda acceder a servicios internos.
    if (!(await validatePublicHost(url.hostname))) {
      return res.status(400).json({ error: "La dirección no es pública o no se puede validar. Comprueba el dominio del proveedor." });
    }

    const upstream = await fetch(url.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(60000),
      headers: { "Accept": "application/x-mpegURL, audio/x-mpegurl, text/plain, */*" }
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      return res.status(502).json({ error: "El proveedor ha redirigido la petición. Prueba con la URL directa de la lista." });
    }
    if (!upstream.ok) {
      return res.status(502).json({ error: "El proveedor respondió con HTTP " + upstream.status + "." });
    }

    const declared = Number(upstream.headers.get("content-length") || 0);
    if (declared > MAX_BYTES) {
      return res.status(413).json({ error: "La lista supera el tamaño máximo permitido (30 MB)." });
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
        return res.status(413).json({ error: "La lista supera el tamaño máximo permitido (30 MB)." });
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
    // Enviar la lista como respuesta transmitida por partes para superar el límite
    // de 4,5 MB de las respuestas JSON no transmitidas de Vercel.
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
    res.setHeader("Content-Length", String(Buffer.byteLength(text, "utf8")));
    const chunkSize = 64 * 1024;
    for (let offset = 0; offset < text.length; offset += chunkSize) {
      res.write(text.slice(offset, offset + chunkSize));
    }
    return res.end();
  } catch (error) {
    const message = error?.name === "TimeoutError"
      ? "El proveedor ha tardado demasiado en responder."
      : "No se pudo conectar con el proveedor. Comprueba la dirección y que el servicio esté disponible.";
    return res.status(502).json({ error: message });
  }
}
