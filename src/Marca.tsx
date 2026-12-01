/* El logo oficial del festival, en vectores. Se sacó de los trazos
   del media kit original en Illustrator (sin la sombra, que ahí es
   una imagen borrosa aparte), así que se ve nítido a cualquier
   tamaño. La sombra se agrega con CSS. */
export default function Marca({ chica = false }: { chica?: boolean }) {
  return (
    <h1 className={chica ? "marca marca-chica" : "marca"}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/marca/logo.svg" alt="Demo Fest" width={749} height={615} />
    </h1>
  );
}
