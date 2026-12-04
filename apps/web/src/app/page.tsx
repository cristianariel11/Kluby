import Link from "next/link";

const steps = [
  { n: "01", title: "Elegí la fecha", text: "El boliche publica la noche, las zonas y el precio de cada mesa." },
  { n: "02", title: "Reservá y pagá", text: "La mesa queda tomada en el momento. El pago de este corte es simulado." },
  { n: "03", title: "Entrá con QR", text: "La reserva confirmada genera un código. En la puerta se valida una sola vez." },
];

export default function HomePage() {
  return (
    <>
      <section className="hero">
        <p className="kicker">Reservas de boliches</p>
        <h1>La fila no debería empezar en el teléfono.</h1>
        <p className="lede">
          Kluby ordena cada fecha: mesas, precios y entradas. Quien sale elige una mesa en minutos.
          Quien abre el boliche ve la noche armada, sin chats sueltos.
        </p>
        <div className="row" style={{ marginTop: 28 }}>
          <Link className="btn btn-gold" href="/explorar">
            Ver boliches
          </Link>
          <Link className="btn btn-ghost" href="/registro">
            Soy dueño
          </Link>
        </div>
      </section>
      <section className="steps">
        <div className="grid-3">
          {steps.map((step) => (
            <article className="card" key={step.n}>
              <div className="step-no">{step.n}</div>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
