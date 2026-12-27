import { createTransport } from 'nodemailer';

export interface Email {
  to: string;
  subject: string;
  text: string;
  /** The same when an email is sent again after a lost answer. */
  idempotencyKey: string;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}

interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
}

export function createSmtpMailer({ host, port, user, pass, from }: SmtpConfig): Mailer {
  const transport = createTransport({
    host,
    port,
    secure: port === 465,
    // Never send the password over an unencrypted connection.
    requireTLS: Boolean(user),
    auth: user ? { user, pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
  return {
    async send({ idempotencyKey, ...email }) {
      // Many mail services drop a second message with the same id.
      await transport.sendMail({ from, ...email, messageId: `<${idempotencyKey}@pipeline-runner.example>` });
    },
  };
}
