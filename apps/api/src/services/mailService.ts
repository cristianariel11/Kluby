import nodemailer from "nodemailer";
import { publicAppUrl } from "./paymentService.js";

/** SMTP es opcional: sin SMTP_HOST el token de recuperación vuelve en la respuesta (modo demo). */
export const isSmtpConfigured = () => Boolean(process.env.SMTP_HOST);

let transporter: nodemailer.Transporter | null = null;

function getTransporter() {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT ?? 587);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transporter;
}

export async function sendPasswordResetEmail(to: string, fullName: string, token: string) {
  const link = `${publicAppUrl()}/login.html?reset=${encodeURIComponent(token)}`;
  await getTransporter().sendMail({
    from: process.env.SMTP_FROM ?? "Kluby <no-reply@kluby.app>",
    to,
    subject: "Recuperá tu contraseña de Kluby",
    text: `Hola ${fullName}:\n\nPara elegir una nueva contraseña entrá a ${link}\nEl enlace vence en 30 minutos.\n\nSi no lo pediste, ignorá este mensaje.`,
    html: `<p>Hola ${fullName}:</p><p>Para elegir una nueva contraseña hacé clic acá:</p><p><a href="${link}">${link}</a></p><p>El enlace vence en 30 minutos. Si no lo pediste, ignorá este mensaje.</p>`,
  });
}
