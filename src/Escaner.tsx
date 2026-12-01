"use client";

/* ============================================================
   ESCÁNER
   ------------------------------------------------------------
   Con señal: cada QR va al servidor y la base decide (es la que
   garantiza el un solo uso entre todas las puertas).

   Sin señal (o si el servidor tarda más de 3 s): decide el
   teléfono con lo que tiene guardado.
     1. La firma del QR se verifica con la llave pública.
     2. El folio se busca en la lista de pagados descargada.
     3. Se marca aquí y se encola; al volver la señal se manda a
        /api/acceso/sincronizar, y lo que no cuadre queda como choque
        en la consola.
   La lista se refresca cada minuto mientras haya señal: solo los
   cambios, y completa cada media hora, para no gastar las lecturas
   diarias del plan gratis de Cloudflare.
   ============================================================ */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import jsQR from "jsqr";
import * as ed from "@noble/ed25519";
import type { ListaAcceso, Resultado, Veredicto } from "../compartido/api";
import { base64urlABytes, folioValido, normalizarFolio, partirCodigo } from "../compartido/codigo";
import { EVENTO } from "../compartido/evento";
import { ventanaDeLista } from "../compartido/ventana";

type Pendiente = { id: string; codigo?: string; folio?: string; puerta: string; hora: number };

type Pantalla = Resultado & {
  /** Número de escaneo, para que una respuesta tardía del servidor sepa a qué pantalla corresponde. */
  escaneo?: number;
  sinSenal?: boolean;
  /** Si el staff puede dejar pasar de todos modos (solo sin señal). */
  forzable?: { codigo?: string; folio?: string };
  mensaje?: string;
};

/** descargada: hora del teléfono al recibirla; completa: hora de la última lista entera. */
type ListaGuardada = ListaAcceso & { descargada: number; ultimaCompleta: number };

const prefijo = EVENTO.prefijo;
const evento = EVENTO.nombre;

const CLAVE = {
  puerta: "boletos:puerta",
  lista: "boletos:lista",
  cola: "boletos:cola",
  marcas: "boletos:marcas",
  llave: "boletos:llave-publica",
};

function leer<T>(clave: string, defecto: T): T {
  try {
    const v = localStorage.getItem(clave);
    return v ? (JSON.parse(v) as T) : defecto;
  } catch {
    return defecto;
  }
}

function guardar(clave: string, valor: unknown) {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch {
    /* Sin almacenamiento el escáner sigue funcionando con señal. */
  }
}

const reloj = new Intl.DateTimeFormat("es-MX", {
  timeZone: "America/Chihuahua",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const hora = (v: string | number | undefined) => (v === undefined ? "" : reloj.format(new Date(v)));

async function sha256(texto: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto.trim()));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/* ------------------------------------------------------------
   Sonido y vibración: el staff no siempre está viendo la pantalla.
   ------------------------------------------------------------ */
let audio: AudioContext | null = null;
function sonar(bueno: boolean) {
  try {
    if (!audio) return;
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.connect(g);
    g.connect(audio.destination);
    o.type = bueno ? "sine" : "square";
    o.frequency.value = bueno ? 1046 : 180;
    g.gain.value = 0.15;
    o.start();
    o.stop(audio.currentTime + (bueno ? 0.12 : 0.5));
  } catch {
    /* sin sonido */
  }
  navigator.vibrate?.(bueno ? 80 : [250, 100, 250]);
}

const TITULOS: Record<Veredicto, string> = {
  adelante: "Adelante",
  "ya-usado": "Ya se usó",
  "todavia-no": "Todavía no",
  cerrado: "Evento cerrado",
  "no-pagado": "No pagado",
  "no-valido": "No válido",
};

type Detector = { detect(fuente: CanvasImageSource): Promise<{ rawValue: string }[]> };

export default function Escaner() {
  const [puerta, setPuerta] = useState("");
  const [borradorPuerta, setBorradorPuerta] = useState("");
  const [listo, setListo] = useState(false);
  const [lista, setLista] = useState<ListaGuardada | null>(null);
  const [cola, setCola] = useState<Pendiente[]>([]);
  const [marcas, setMarcas] = useState<Record<string, number>>({});
  const [enLinea, setEnLinea] = useState(true);
  const [pantalla, setPantalla] = useState<Pantalla | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [camara, setCamara] = useState<"apagada" | "prendida" | "error">("apagada");
  const [aqui, setAqui] = useState(0);
  const [folioManual, setFolioManual] = useState("");
  const [aviso, setAviso] = useState("");
  const [, setTic] = useState(0);

  const video = useRef<HTMLVideoElement>(null);
  const lienzo = useRef<HTMLCanvasElement | null>(null);
  const detector = useRef<Detector | null>(null);
  const ultimo = useRef<{ texto: string; cuando: number }>({ texto: "", cuando: 0 });
  const contador = useRef(0);
  /* Entradas que se encolaron sin señal mientras el servidor todavía
     podía contestar: escaneo → id en la cola. No se suben hasta saber. */
  const enEspera = useRef(new Map<number, string>());
  /* Escaneos cuya petición al servidor sigue viva. */
  const pendientes = useRef(new Set<number>());
  /* Refs con lo último, para el bucle de la cámara y los temporizadores. */
  const [llavePublica, setLlavePublica] = useState(() => leer(CLAVE.llave, ""));
  const estado = useRef({ ocupado, pantalla, cola, puerta, lista, llave: llavePublica });
  estado.current = { ocupado, pantalla, cola, puerta, lista, llave: llavePublica };

  const pub = useMemo(() => (llavePublica ? base64urlABytes(llavePublica) : null), [llavePublica]);
  const porFolio = useMemo(() => new Map((lista?.boletos ?? []).map((b) => [b.f, b])), [lista]);
  const porExterno = useMemo(
    () => new Map((lista?.boletos ?? []).filter((b) => b.x).map((b) => [b.x!, b])),
    [lista],
  );
  /* Diferencia entre el reloj del servidor y el del teléfono. */
  const ajuste = lista ? lista.ahora - lista.descargada : 0;

  /* --- arranque: lo guardado en el teléfono --- */
  useEffect(() => {
    setPuerta(leer(CLAVE.puerta, ""));
    setLista(leer<ListaGuardada | null>(CLAVE.lista, null));
    setCola(leer<Pendiente[]>(CLAVE.cola, []));
    setMarcas(leer<Record<string, number>>(CLAVE.marcas, {}));
    setListo(true);
    navigator.serviceWorker?.register("/sw-acceso.js").catch(() => {});
    const t = setInterval(() => setTic((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (listo) guardar(CLAVE.cola, cola);
  }, [cola, listo]);

  /* Pasado el evento, el teléfono borra nombres y folios de la lista
     (compartido/ventana.ts). Espera a que la cola de entradas sin
     señal se haya subido: esas no se pierden. */
  useEffect(() => {
    if (!listo || !lista || lista.boletos.length === 0 || cola.length > 0) return;
    const v = ventanaDeLista(lista.tipos);
    const ahoraServidor = Date.now() + (lista.ahora - lista.descargada);
    if (v && ahoraServidor > v.hasta) {
      const vacia: ListaGuardada = { ...lista, boletos: [], entraron: [] };
      setLista(vacia);
      guardar(CLAVE.lista, vacia);
      setMarcas({});
    }
  }, [listo, lista, cola]);
  useEffect(() => {
    if (listo) guardar(CLAVE.marcas, marcas);
  }, [marcas, listo]);

  /* --- lista y sincronización --- */
  const bajarLista = useCallback(async () => {
    try {
      /* La llave pública se guarda: sin ella no se puede verificar sin señal. */
      if (!estado.current.llave) {
        const r = await fetch("/api/acceso/llave", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
        if (r.ok) {
          const { llavePublica: k } = (await r.json()) as { llavePublica: string };
          if (k) {
            setLlavePublica(k);
            guardar(CLAVE.llave, k);
          }
        }
      }
      const previa = estado.current.lista;
      const cambios = previa && Date.now() - previa.ultimaCompleta < 30 * 60_000;
      const res = await fetch(`/api/acceso/lista?desde=${cambios ? previa.ahora : 0}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(String(res.status));
      const llegada = (await res.json()) as ListaAcceso;
      let nueva: ListaGuardada;
      if (llegada.completa || !previa) {
        nueva = { ...llegada, descargada: Date.now(), ultimaCompleta: Date.now() };
      } else {
        const porFolio = new Map(previa.boletos.map((b) => [b.f, b]));
        for (const b of llegada.boletos) porFolio.set(b.f, b);
        for (const f of llegada.entraron) {
          const b = porFolio.get(f);
          if (b) porFolio.set(f, { ...b, e: 1 });
        }
        nueva = { ...previa, ahora: llegada.ahora, tipos: llegada.tipos, boletos: [...porFolio.values()], descargada: Date.now() };
      }
      setLista(nueva);
      guardar(CLAVE.lista, nueva);
      setEnLinea(true);
    } catch {
      setEnLinea(false);
    }
  }, []);

  const subirCola = useCallback(async () => {
    /* Lotes de 15: el plan gratis de Cloudflare permite pocas consultas
       por petición. Si hay más en la cola, salen en las siguientes
       vueltas (cada 15 s). */
    const retenidos = new Set(enEspera.current.values());
    const lote = estado.current.cola.filter((p) => !retenidos.has(p.id)).slice(0, 15);
    if (lote.length === 0) return;
    try {
      const res = await fetch("/api/acceso/sincronizar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entradas: lote }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(String(res.status));
      const { resultados } = (await res.json()) as { resultados: { veredicto: string }[] };
      const enviados = new Set(lote.map((p) => p.id));
      setCola((c) => c.filter((p) => !enviados.has(p.id)));
      const choques = resultados.filter((r) => r.veredicto === "choque").length;
      setAviso(
        `Sincronizadas ${lote.length} entradas sin señal.` +
          (choques ? ` ${choques} quedaron para revisión de los organizadores.` : ""),
      );
      setEnLinea(true);
    } catch {
      setEnLinea(false);
    }
  }, []);

  useEffect(() => {
    if (!puerta) return;
    bajarLista();
    const l = setInterval(bajarLista, 60_000);
    const s = setInterval(subirCola, 15_000);
    const alVolver = () => {
      subirCola();
      bajarLista();
    };
    window.addEventListener("online", alVolver);
    return () => {
      clearInterval(l);
      clearInterval(s);
      window.removeEventListener("online", alVolver);
    };
  }, [puerta, bajarLista, subirCola]);

  /* --- decidir sin señal --- */
  const encolar = useCallback(
    (entrada: { codigo?: string; folio?: string }, folio: string | undefined, momento: number, escaneo?: number) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setCola((c) => [...c, { id, ...entrada, puerta: estado.current.puerta, hora: momento }]);
      if (folio) setMarcas((m) => ({ ...m, [folio]: momento }));
      if (escaneo !== undefined) enEspera.current.set(escaneo, id);
    },
    [],
  );

  const decidirSinSenal = useCallback(
    async (entrada: { codigo?: string; folio?: string }, escaneo: number): Promise<Pantalla> => {
      const momento = Date.now() + ajuste;
      let boleto: ListaAcceso["boletos"][number] | undefined;

      if (entrada.codigo) {
        const leido = partirCodigo(entrada.codigo, prefijo);
        if (leido) {
          let firmaOk = false;
          try {
            firmaOk = !!pub && (await ed.verifyAsync(base64urlABytes(leido.firma), new TextEncoder().encode(leido.mensaje), pub));
          } catch {
            firmaOk = false;
          }
          if (!firmaOk) return { veredicto: "no-valido", sinSenal: true, mensaje: "La firma del código no es auténtica." };
          boleto = porFolio.get(leido.folio);
          if (!boleto) {
            return {
              veredicto: "no-pagado",
              folio: leido.folio,
              sinSenal: true,
              mensaje: "Código auténtico, pero no está en la lista de pagados descargada.",
              forzable: entrada,
            };
          }
        } else {
          boleto = porExterno.get(await sha256(entrada.codigo));
          if (!boleto) {
            return {
              veredicto: "no-valido",
              sinSenal: true,
              mensaje: "No es un código de este evento ni de la lista importada.",
              forzable: entrada,
            };
          }
        }
      } else if (entrada.folio) {
        boleto = porFolio.get(entrada.folio);
        if (!boleto) {
          return { veredicto: "no-valido", folio: entrada.folio, sinSenal: true, mensaje: "Ese folio no está en la lista de pagados.", forzable: entrada };
        }
      }
      if (!boleto) return { veredicto: "no-valido", sinSenal: true };

      const datos = { folio: boleto.f, nombre: boleto.n, tipo: boleto.t, tipoNombre: lista?.tipos.find((t) => t.id === boleto!.t)?.nombre ?? boleto.t };
      const marca = marcas[boleto.f];
      if (boleto.e || marca) {
        return { veredicto: "ya-usado", ...datos, sinSenal: true, hora: marca ? new Date(marca).toISOString() : undefined };
      }
      const tipo = lista?.tipos.find((t) => t.id === boleto!.t);
      if (tipo && momento < tipo.entraDesde) {
        return { veredicto: "todavia-no", ...datos, sinSenal: true, hora: new Date(tipo.entraDesde).toISOString() };
      }
      if (tipo && momento > tipo.cierra) return { veredicto: "cerrado", ...datos, sinSenal: true };

      encolar(entrada, boleto.f, momento, escaneo);
      return { veredicto: "adelante", ...datos, sinSenal: true };
    },
    [ajuste, prefijo, pub, porFolio, porExterno, marcas, lista, encolar],
  );

  /* --- un escaneo --- */
  const marcarDelServidor = useCallback(
    (r: Resultado) => {
      if (r.folio && (r.veredicto === "adelante" || r.veredicto === "ya-usado")) {
        const f = r.folio;
        setMarcas((m) => (m[f] ? m : { ...m, [f]: Date.now() + ajuste }));
      }
    },
    [ajuste],
  );

  const procesar = useCallback(
    async (entrada: { codigo?: string; folio?: string }) => {
      setOcupado(true);
      const escaneo = ++contador.current;

      /* El servidor tiene 3 s para contestar antes de que el teléfono
         decida con su lista; pero la petición sigue viva hasta 15 s.
         Si el servidor contesta tarde (base que despierta, señal
         lenta), su respuesta manda: reemplaza la decisión provisional
         y saca de la cola lo que se haya anotado sin señal. Si no, el
         servidor podría marcar el boleto mientras el staff ve rojo. */
      const control = new AbortController();
      const limite = setTimeout(() => control.abort(), 15_000);
      type Respuesta = { tipo: "ok"; r: Resultado } | { tipo: "sesion" };
      const pedido: Promise<Respuesta> = fetch("/api/acceso/entrada", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...entrada, puerta: estado.current.puerta }),
        signal: control.signal,
      }).then(async (res) => {
        if (res.status === 401) return { tipo: "sesion" as const };
        if (!res.ok) throw new Error(String(res.status));
        return { tipo: "ok" as const, r: (await res.json()) as Resultado };
      });
      pedido.finally(() => clearTimeout(limite)).catch(() => {});

      let primera: Respuesta | "lento" | "falla";
      try {
        primera = await Promise.race([pedido, new Promise<"lento">((ok) => setTimeout(() => ok("lento"), 3000))]);
      } catch {
        primera = "falla";
      }

      if (typeof primera === "object") {
        const r: Pantalla =
          primera.tipo === "sesion"
            ? { veredicto: "no-valido", mensaje: "La sesión del escáner venció. Recarga la página." }
            : { ...primera.r, escaneo };
        if (primera.tipo === "ok") {
          setEnLinea(true);
          marcarDelServidor(primera.r);
        }
        if (r.veredicto === "adelante") setAqui((n) => n + 1);
        sonar(r.veredicto === "adelante");
        setPantalla(r);
        setOcupado(false);
        return;
      }

      setEnLinea(false);
      if (primera === "lento") pendientes.current.add(escaneo);
      const provisional = { ...(await decidirSinSenal(entrada, escaneo)), escaneo };
      if (provisional.veredicto === "adelante") setAqui((n) => n + 1);
      sonar(provisional.veredicto === "adelante");
      setPantalla(provisional);
      setOcupado(false);

      if (primera === "falla") {
        enEspera.current.delete(escaneo);
        return;
      }

      pedido
        .then((respuesta) => {
          pendientes.current.delete(escaneo);
          const idCola = enEspera.current.get(escaneo);
          enEspera.current.delete(escaneo);
          if (respuesta.tipo !== "ok") return;
          const r = respuesta.r;
          setEnLinea(true);
          marcarDelServidor(r);
          /* El servidor ya lo registró (o lo rechazó): lo anotado sin señal sobra. */
          if (idCola) setCola((c) => c.filter((p) => p.id !== idCola));
          const antes = estado.current.pantalla?.escaneo === escaneo ? estado.current.pantalla : provisional;
          const eraVerde = antes.veredicto === "adelante";
          const esVerde = r.veredicto === "adelante";
          if (eraVerde !== esVerde) setAqui((n) => n + (esVerde ? 1 : -1));
          if (estado.current.pantalla?.escaneo === escaneo) {
            if (eraVerde !== esVerde) sonar(esVerde);
            setPantalla({ ...r, escaneo, mensaje: "Respuesta del servidor (llegó tarde)" });
          } else if (antes.veredicto !== r.veredicto || antes.forzable) {
            setAviso(`Corrección: ${r.nombre ?? r.folio ?? "el boleto anterior"} · el servidor dice ${TITULOS[r.veredicto]}.`);
          }
        })
        .catch(() => {
          /* Nunca contestó: se queda la decisión sin señal y su entrada encolada se sube después. */
          pendientes.current.delete(escaneo);
          enEspera.current.delete(escaneo);
        });
    },
    [decidirSinSenal, marcarDelServidor],
  );

  const forzar = () => {
    if (!pantalla?.forzable) return;
    const momento = Date.now() + ajuste;
    const esperando = pantalla.escaneo !== undefined && pendientes.current.has(pantalla.escaneo);
    encolar(pantalla.forzable, pantalla.folio, momento, esperando ? pantalla.escaneo : undefined);
    setAqui((n) => n + 1);
    sonar(true);
    setPantalla({
      veredicto: "adelante",
      escaneo: pantalla.escaneo,
      folio: pantalla.folio,
      sinSenal: true,
      mensaje: "Se dejó pasar y quedó anotado para revisión.",
    });
  };

  /* Verde se quita solo; lo demás espera un toque, para que nadie
     se pierda un rojo. */
  useEffect(() => {
    if (pantalla?.veredicto !== "adelante") return;
    const t = setTimeout(() => setPantalla(null), 1800);
    return () => clearTimeout(t);
  }, [pantalla]);

  /* --- cámara --- */
  useEffect(() => {
    if (camara !== "prendida") return;
    let vivo = true;
    let flujo: MediaStream | null = null;
    let candado: { release(): Promise<void> } | null = null;

    (async () => {
      try {
        flujo = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (!vivo || !video.current) return;
        video.current.srcObject = flujo;
        await video.current.play();
        const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
        if (BD) {
          try {
            detector.current = new BD({ formats: ["qr_code"] });
          } catch {
            detector.current = null;
          }
        }
        candado = (await (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock
          ?.request("screen")
          .catch(() => null)) ?? null;
      } catch {
        setCamara("error");
      }
    })();

    const leerCuadro = async () => {
      const v = video.current;
      const { ocupado: o, pantalla: p } = estado.current;
      if (!vivo || !v || o || p || v.readyState < 2) return;
      let texto: string | null = null;
      try {
        if (detector.current) {
          const hallados = await detector.current.detect(v);
          texto = hallados[0]?.rawValue ?? null;
        } else {
          const ancho = 640;
          const alto = Math.round((v.videoHeight / v.videoWidth) * ancho) || 480;
          lienzo.current ??= document.createElement("canvas");
          const c = lienzo.current;
          c.width = ancho;
          c.height = alto;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(v, 0, 0, ancho, alto);
          texto = jsQR(ctx.getImageData(0, 0, ancho, alto).data, ancho, alto, { inversionAttempts: "dontInvert" })?.data ?? null;
        }
      } catch {
        texto = null;
      }
      if (!texto) return;
      /* El mismo código frente a la cámara no se procesa dos veces seguidas. */
      const ahora = Date.now();
      if (texto === ultimo.current.texto && ahora - ultimo.current.cuando < 4000) return;
      ultimo.current = { texto, cuando: ahora };
      procesar({ codigo: texto });
    };

    const intervalo = setInterval(leerCuadro, 150);
    return () => {
      vivo = false;
      clearInterval(intervalo);
      flujo?.getTracks().forEach((t) => t.stop());
      candado?.release().catch(() => {});
    };
  }, [camara, procesar]);

  /* --- pantallas --- */
  if (!listo) return <main className="escaner" />;

  if (!puerta) {
    return (
      <main className="escaner escaner-inicio">
        <h1>{evento}</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const p = borradorPuerta.trim().slice(0, 40);
            if (!p) return;
            setPuerta(p);
            guardar(CLAVE.puerta, p);
          }}
        >
          <label className="campo">
            <span>¿En qué puerta estás?</span>
            <input value={borradorPuerta} onChange={(e) => setBorradorPuerta(e.target.value)} placeholder="Puerta 1" autoFocus />
          </label>
          <button className="boton">Empezar</button>
        </form>
      </main>
    );
  }

  const minutos = lista ? Math.floor((Date.now() - lista.descargada) / 60_000) : null;

  return (
    <main className="escaner">
      <div className={`barra ${enLinea ? "" : "barra-sin-senal"}`}>
        <span>
          <strong>{puerta}</strong>
        </span>
        <span>{enLinea ? "En línea" : "Sin señal"}</span>
        <span>
          {lista ? `Lista: ${lista.boletos.length}${minutos !== null && minutos > 1 ? `, hace ${minutos} min` : ""}` : "Sin lista"}
        </span>
        {cola.length > 0 && <span className="pendientes">{cola.length} por sincronizar</span>}
        <span>Aquí: {aqui}</span>
      </div>

      {aviso && (
        <p className="aviso-escaner" onClick={() => setAviso("")}>
          {aviso}
        </p>
      )}

      <div className="visor">
        {camara === "prendida" ? (
          <>
            <video ref={video} playsInline muted autoPlay />
            <div className="mira" aria-hidden="true" />
            {ocupado && <p className="verificando">Verificando…</p>}
          </>
        ) : (
          <button
            className="boton boton-grande"
            onClick={() => {
              try {
                audio ??= new AudioContext();
                audio.resume();
              } catch {
                /* sin sonido */
              }
              setCamara("prendida");
            }}
          >
            {camara === "error" ? "No se pudo abrir la cámara. Reintentar" : "Abrir cámara"}
          </button>
        )}
      </div>

      <form
        className="manual"
        onSubmit={(e) => {
          e.preventDefault();
          const f = normalizarFolio(folioManual);
          if (!folioValido(f)) {
            setAviso("El folio son 8 letras y números, como aparece arriba del código.");
            return;
          }
          setFolioManual("");
          procesar({ folio: f });
        }}
      >
        <input
          value={folioManual}
          onChange={(e) => setFolioManual(e.target.value)}
          placeholder="Folio a mano"
          autoCapitalize="characters"
          autoComplete="off"
          aria-label="Folio a mano"
        />
        <button className="boton boton-chico">Revisar</button>
      </form>

      <button
        className="cambiar-puerta"
        onClick={() => {
          setPuerta("");
          setCamara("apagada");
        }}
      >
        Cambiar de puerta
      </button>

      {pantalla && (
        <div
          className={`veredicto veredicto-${pantalla.veredicto}${pantalla.veredicto === "adelante" && pantalla.tipo === "vip" ? " veredicto-vip" : ""}`}
          onClick={() => setPantalla(null)}
          role="alert"
        >
          <p className="veredicto-titulo">
            {pantalla.veredicto === "adelante" && pantalla.tipo === "vip" ? "VIP · Adelante" : TITULOS[pantalla.veredicto]}
          </p>
          {pantalla.nombre && <p className="veredicto-nombre">{pantalla.nombre}</p>}
          {pantalla.tipoNombre && <p className="veredicto-tipo">{pantalla.tipoNombre}</p>}
          {pantalla.veredicto === "ya-usado" && (
            <p>
              {pantalla.hora ? `Entró a las ${hora(pantalla.hora)}` : "Ya había entrado"}
              {pantalla.puerta ? ` por ${pantalla.puerta}` : ""}
            </p>
          )}
          {pantalla.veredicto === "todavia-no" && <p>Su entrada es desde las {hora(pantalla.hora)}</p>}
          {pantalla.veredicto === "no-pagado" && pantalla.estado && <p>Compra {pantalla.estado}</p>}
          {pantalla.veredicto === "adelante" && pantalla.tipo === "vip" && <p>Área VIP y degustación de bienvenida</p>}
          {pantalla.mensaje && <p className="veredicto-mensaje">{pantalla.mensaje}</p>}
          {pantalla.folio && <p className="veredicto-folio">{pantalla.folio}</p>}
          {pantalla.sinSenal && <p className="veredicto-mensaje">Decidido sin señal</p>}
          {pantalla.forzable && (
            <button
              className="boton boton-claro"
              onClick={(e) => {
                e.stopPropagation();
                forzar();
              }}
            >
              Dejar pasar y anotar
            </button>
          )}
          {pantalla.veredicto !== "adelante" && <p className="veredicto-toque">Toca para seguir</p>}
        </div>
      )}
    </main>
  );
}
