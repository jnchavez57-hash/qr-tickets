/* La app del navegador. Cuatro páginas, elegidas por la ruta:
   /, /compra/<llave>, /admin y /acceso. Las dos últimas solo
   llegan aquí si el Worker ya revisó el candado. */
import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import Portada from "./Portada";
import Compra from "./Compra";
import "./estilos.css";

function NoExiste() {
  return (
    <main className="compra">
      <section className="estado estado-cancelada">
        <h2>Esta página no existe</h2>
        <p>
          <a href="/">Ir a los boletos</a>
        </p>
      </section>
    </main>
  );
}

/* Consola y escáner se descargan aparte (import dinámico): el
   comprador nunca baja su código. Se esperan ANTES de pintar, en vez
   de usar lazy + Suspense en la raíz: el cambio del "cargando" a la
   página dejaba un error de React (removeChild) en la primera visita. */
async function elegirPagina(): Promise<ComponentType> {
  const ruta = location.pathname.replace(/\/+$/, "") || "/";
  const compra = ruta.match(/^\/compra\/([A-Za-z0-9_-]{20,40})$/);
  if (compra) return () => <Compra llave={compra[1]} />;
  if (ruta === "/admin") return (await import("./Admin")).default;
  if (ruta === "/acceso") return (await import("./Escaner")).default;
  if (ruta === "/") return Portada;
  return NoExiste;
}

const raiz = createRoot(document.getElementById("raiz")!);
elegirPagina()
  .then((Pagina) =>
    raiz.render(
      <StrictMode>
        <Pagina />
      </StrictMode>,
    ),
  )
  .catch(() =>
    raiz.render(
      <main className="compra">
        <section className="estado estado-cancelada">
          <h2>No se pudo cargar la página</h2>
          <p>Revisa tu conexión y recarga.</p>
        </section>
      </main>,
    ),
  );
