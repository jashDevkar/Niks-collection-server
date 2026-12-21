import nodemailer from "nodemailer";
import dotenv from "dotenv";

dotenv.config();

// Email is sent through an SMTP account set in server/.env:
//   SMTP_HOST      a provider nodemailer knows by name (e.g. "gmail"), or a server host (e.g. "smtp.zoho.in")
//   SMTP_PORT      only for a server host; default 465
//   SMTP_MAIL      the address emails are sent from
//   SMTP_PASSWORD  its password (for Gmail: an App Password, not your normal password)
export const emailConfigured = () =>
  Boolean(process.env.SMTP_HOST && process.env.SMTP_MAIL && process.env.SMTP_PASSWORD);

let transporter;
function getTransporter() {
  if (transporter) return transporter;
  const host = process.env.SMTP_HOST.trim();
  const auth = { user: process.env.SMTP_MAIL, pass: process.env.SMTP_PASSWORD };
  if (host.includes(".")) {
    const port = Number(process.env.SMTP_PORT) || 465;
    transporter = nodemailer.createTransport({ host, port, secure: port === 465, auth });
  } else {
    transporter = nodemailer.createTransport({ service: host, auth });
  }
  return transporter;
}

// Sends one email. Never throws: returns { success, error?, notConfigured? }.
const sendMail = async ({ to, subject, html }) => {
  if (!emailConfigured()) {
    return {
      success: false,
      notConfigured: true,
      error: "email isn't set up (add SMTP_HOST, SMTP_MAIL and SMTP_PASSWORD to server/.env)",
    };
  }
  try {
    const info = await getTransporter().sendMail({
      from: `Niks Collection <${process.env.SMTP_MAIL}>`,
      to,
      subject,
      html,
    });
    return { success: true, info };
  } catch (error) {
    return { success: false, error: error.message };
  }
};

export default sendMail;
